import type { PrismaClient } from '@/generated/client'

/**
 * Append-only audit trail for administration.
 *
 * The summary is deliberately small and non-secret: ids, field names, previous
 * and next values. Passwords, tokens and payment credentials never belong here.
 * A failed audit write must not silently disappear, so callers pass the same
 * transaction client used for the change; if the write fails the change rolls
 * back with it.
 *
 * `targetId` is only for a user target, because the column is a relation. Plans
 * and jobs record their id inside `detail` instead; storing a non-user id in the
 * relation would break the foreign key.
 */

export type AuditAction =
  | 'user.status_changed'
  | 'user.role_changed'
  | 'plan.created'
  | 'plan.updated'
  | 'plan.version_created'
  | 'plan.active_changed'
  | 'subscription.cancelled'
  | 'job.created'
  | 'job.updated'
  | 'job.deleted'
  | 'job.moderated'
  | 'job.featured_changed'
  | 'job.verified_changed'
  | 'job.share_revoked'

export interface AuditInput {
  actorId: string
  action: AuditAction
  /** A user id, or omitted when the target is a plan, job or subscription. */
  targetId?: string
  detail: Record<string, unknown>
}

type Db = Pick<PrismaClient, 'auditLog'>

export async function recordAudit(db: Db, input: AuditInput): Promise<void> {
  await db.auditLog.create({
    data: {
      actorId: input.actorId,
      action: input.action,
      targetId: input.targetId ?? null,
      detailJson: JSON.stringify(input.detail),
    },
  })
}

export interface AuditEntry {
  id: string
  action: string
  detail: Record<string, unknown>
  createdAt: string
  actor: { id: string; name: string; email: string | null } | null
  target: { id: string; name: string; email: string | null } | null
}

export async function listAudit(
  db: Pick<PrismaClient, 'auditLog'>,
  options: { limit?: number; targetId?: string } = {},
): Promise<AuditEntry[]> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200)
  const rows = await db.auditLog.findMany({
    where: options.targetId ? { targetId: options.targetId } : undefined,
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: {
      actor: { select: { id: true, name: true, email: true } },
      target: { select: { id: true, name: true, email: true } },
    },
  })

  return rows.map((row) => {
    let detail: Record<string, unknown> = {}
    try {
      const parsed = JSON.parse(row.detailJson || '{}')
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        detail = parsed as Record<string, unknown>
      }
    } catch {
      // A corrupt summary is shown as empty rather than breaking the page.
    }

    return {
      id: row.id,
      action: row.action,
      detail,
      createdAt: row.createdAt.toISOString(),
      actor: row.actor,
      target: row.target,
    }
  })
}
