import type { PrismaClient } from '@/generated/client'
import type { Entitlements } from '@/lib/billing/plans'
import { entitlementsForUser } from '@/lib/billing/usage'

/**
 * In-app alerts derived from rows the user already owns.
 *
 * Generation is deterministic and idempotent: a stable `dedupeKey` means a
 * refresh updates the text but never duplicates an alert, and a dismissal
 * survives regeneration. Free accounts get deadline and follow-up alerts; Pro
 * also gets high-match job suggestions.
 */

export type AlertKind = 'DEADLINE_DUE' | 'DEADLINE_SOON' | 'STALE_APPLICATION' | 'HIGH_MATCH_JOB'

export const STALE_AFTER_DAYS = 14
export const DUE_SOON_DAYS = 3
export const HIGH_MATCH_SCORE = 75
export const NEW_JOB_DAYS = 21

export interface AlertCandidate {
  kind: AlertKind
  dedupeKey: string
  title: string
  body: string
  href: string
  advanced: boolean
  dueAt: Date | null
}

export interface ApplicationAlertInput {
  id: string
  status: string
  nextActionAt: Date | null
  updatedAt: Date
  job: { id: string; title: string; company: string }
}

export interface JobAlertInput {
  id: string
  title: string
  company: string
  capturedAt: Date
  bestScore: number | null
  hasApplication: boolean
}

const CLOSED = new Set(['REJECTED', 'WITHDRAWN'])
const ALERT_KINDS = new Set<string>([
  'DEADLINE_DUE',
  'DEADLINE_SOON',
  'STALE_APPLICATION',
  'HIGH_MATCH_JOB',
])

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function daysBetween(from: Date, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86_400_000))
}

const KIND_ORDER: Record<AlertKind, number> = {
  DEADLINE_DUE: 0,
  DEADLINE_SOON: 1,
  STALE_APPLICATION: 2,
  HIGH_MATCH_JOB: 3,
}

export function buildAlertCandidates(input: {
  applications: ApplicationAlertInput[]
  jobs: JobAlertInput[]
  now: Date
  includeAdvanced: boolean
}): AlertCandidate[] {
  const { applications, jobs, now, includeAdvanced } = input
  const candidates: AlertCandidate[] = []
  const soon = new Date(now.getTime() + DUE_SOON_DAYS * 86_400_000)

  for (const application of applications) {
    if (CLOSED.has(application.status)) continue

    if (application.nextActionAt) {
      const due = application.nextActionAt
      if (due.getTime() <= now.getTime()) {
        candidates.push({
          kind: 'DEADLINE_DUE',
          dedupeKey: `deadline:${application.id}:${dayKey(due)}`,
          title: `Follow up: ${application.job.title}`,
          body: `${application.job.company} — the next action was due ${dayKey(due)}. Do it or move the date.`,
          href: `/jobs/${application.job.id}`,
          advanced: false,
          dueAt: due,
        })
      } else if (due.getTime() <= soon.getTime()) {
        candidates.push({
          kind: 'DEADLINE_SOON',
          dedupeKey: `soon:${application.id}:${dayKey(due)}`,
          title: `Due soon: ${application.job.title}`,
          body: `${application.job.company} — next action on ${dayKey(due)}.`,
          href: `/jobs/${application.job.id}`,
          advanced: false,
          dueAt: due,
        })
      }
    }

    if (application.status === 'APPLIED' || application.status === 'SCREENING') {
      const age = daysBetween(application.updatedAt, now)
      if (age >= STALE_AFTER_DAYS) {
        candidates.push({
          kind: 'STALE_APPLICATION',
          dedupeKey: `stale:${application.id}:${dayKey(application.updatedAt)}`,
          title: `No update from ${application.job.company}`,
          body: `Still ${application.status.toLowerCase()} after ${age} days. Send one short follow-up, or close it.`,
          href: `/jobs/${application.job.id}`,
          advanced: false,
          dueAt: application.updatedAt,
        })
      }
    }
  }

  if (includeAdvanced) {
    for (const job of jobs) {
      if (job.hasApplication || job.bestScore === null || job.bestScore < HIGH_MATCH_SCORE) continue
      const age = daysBetween(job.capturedAt, now)
      if (age > NEW_JOB_DAYS) continue
      candidates.push({
        kind: 'HIGH_MATCH_JOB',
        dedupeKey: `match:${job.id}`,
        title: `${job.bestScore}% match: ${job.title}`,
        body: `${job.company} · captured ${age === 0 ? 'today' : `${age} days ago`} and not tracked yet.`,
        href: `/jobs/${job.id}`,
        advanced: true,
        dueAt: null,
      })
    }
  }

  return candidates.sort((a, b) => {
    const kind = KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
    if (kind !== 0) return kind
    const dueA = a.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER
    const dueB = b.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER
    if (dueA !== dueB) return dueA - dueB
    return a.title.localeCompare(b.title)
  })
}

export async function syncAlerts(
  db: PrismaClient,
  userId: string,
  entitlements: Entitlements,
  now = new Date(),
): Promise<number> {
  const [applications, jobs] = await Promise.all([
    db.application.findMany({
      where: { userId },
      select: {
        id: true,
        status: true,
        nextActionAt: true,
        updatedAt: true,
        job: { select: { id: true, title: true, company: true } },
      },
    }),
    db.jobPosting.findMany({
      where: { userId },
      select: {
        id: true,
        title: true,
        company: true,
        capturedAt: true,
        scores: { select: { score: true } },
        application: { select: { id: true } },
      },
    }),
  ])

  const candidates = buildAlertCandidates({
    applications,
    jobs: jobs.map((job) => ({
      id: job.id,
      title: job.title,
      company: job.company,
      capturedAt: job.capturedAt,
      bestScore: job.scores.length ? Math.max(...job.scores.map((score) => score.score)) : null,
      hasApplication: Boolean(job.application),
    })),
    now,
    includeAdvanced: entitlements.jobAlerts === 'advanced',
  })

  for (const candidate of candidates) {
    await db.alert.upsert({
      where: { userId_dedupeKey: { userId, dedupeKey: candidate.dedupeKey } },
      create: { userId, ...candidate },
      update: {
        title: candidate.title,
        body: candidate.body,
        href: candidate.href,
        advanced: candidate.advanced,
        dueAt: candidate.dueAt,
      },
    })
  }

  // Close alerts whose reason no longer exists (the deadline moved, the job was
  // tracked, the application advanced). A dismissed alert stays dismissed.
  const activeKeys = new Set(candidates.map((candidate) => candidate.dedupeKey))
  const open = await db.alert.findMany({
    where: { userId, dismissedAt: null },
    select: { id: true, kind: true, dedupeKey: true },
  })
  const resolvedIds = open
    .filter((row) => ALERT_KINDS.has(row.kind) && !activeKeys.has(row.dedupeKey))
    .map((row) => row.id)
  if (resolvedIds.length) {
    await db.alert.updateMany({
      where: { id: { in: resolvedIds } },
      data: { dismissedAt: now },
    })
  }

  return candidates.length
}

export interface AlertSyncSummary {
  users: number
  alerts: number
  failed: number
}

/**
 * Refresh alerts for every active account. Used by the daily cron and safe to
 * run alongside a page request: `syncAlerts` is idempotent, so the worst case is
 * duplicated work, not duplicated alerts. One failing user does not stop the
 * rest of the batch.
 */
export async function syncAlertsForAllUsers(
  db: PrismaClient,
  now = new Date(),
): Promise<AlertSyncSummary> {
  const users = await db.user.findMany({
    where: { status: 'ACTIVE' },
    select: { id: true },
  })

  let alerts = 0
  let failed = 0

  for (const user of users) {
    try {
      const { entitlements } = await entitlementsForUser(db, user.id, now)
      alerts += await syncAlerts(db, user.id, entitlements, now)
    } catch (error) {
      failed += 1
      console.error('[careerpilot] alert sync failed for one account', error)
    }
  }

  return { users: users.length, alerts, failed }
}

export async function listAlerts(
  db: PrismaClient,
  userId: string,
  includeAdvanced: boolean,
) {
  const rows = await db.alert.findMany({
    where: {
      userId,
      dismissedAt: null,
      ...(includeAdvanced ? {} : { advanced: false }),
    },
  })

  return rows.sort((a, b) => {
    const kind = KIND_ORDER[a.kind as AlertKind] - KIND_ORDER[b.kind as AlertKind]
    if (kind !== 0) return kind
    const dueA = a.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER
    const dueB = b.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER
    if (dueA !== dueB) return dueA - dueB
    return a.createdAt.getTime() - b.createdAt.getTime()
  })
}

export async function unreadAlertCount(
  db: PrismaClient,
  userId: string,
  includeAdvanced: boolean,
): Promise<number> {
  return db.alert.count({
    where: {
      userId,
      readAt: null,
      dismissedAt: null,
      ...(includeAdvanced ? {} : { advanced: false }),
    },
  })
}
