import type { PrismaClient } from '@/generated/client'
import { listAudit, recordAudit } from './audit'
import { HttpError } from './http'
import {
  ALL_ROLES,
  ADMIN_ROLES,
  canGrantRole,
  isAccountRole,
  isAdminRole,
  isSuperAdmin,
  type AccountRole,
} from './roles'

/**
 * Owner-only administration of customer accounts.
 *
 * Callers must already have passed `requireAdmin`; every function here checks
 * the acting account again inside the transaction so a service call can never
 * be turned into a privilege escalation by a stale or forged session. The
 * original `owner` account is immutable here: it is the passphrase door and
 * removing its ADMIN role or suspending it would lock the operator out.
 */

export const OWNER_ID = 'owner'

export const ACCOUNT_STATUSES = ['ACTIVE', 'SUSPENDED', 'DEACTIVATED'] as const
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number]

export const ACCOUNT_ROLES = ALL_ROLES
export { isAccountRole }
export type { AccountRole }

export function isAccountStatus(value: unknown): value is AccountStatus {
  return typeof value === 'string' && (ACCOUNT_STATUSES as readonly string[]).includes(value)
}

const USER_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  status: true,
  emailVerifiedAt: true,
  lastLoginAt: true,
  createdAt: true,
  _count: { select: { jobs: true, applications: true, resumeVariants: true } },
} as const

type UserRow = {
  id: string
  name: string
  email: string | null
  role: string
  status: string
  emailVerifiedAt: Date | null
  lastLoginAt: Date | null
  createdAt: Date
  _count: { jobs: number; applications: number; resumeVariants: number }
}

export interface AdminUserView {
  id: string
  name: string
  email: string | null
  role: string
  status: string
  emailVerified: boolean
  lastLoginAt: string | null
  createdAt: string
  plan: string
  subscriptionStatus: string | null
  currentPeriodEnd: string | null
  counts: { jobs: number; applications: number; resumes: number }
  protected: boolean
}

interface SubscriptionRow {
  status: string
  currentPeriodEnd: Date | null
  plan: { key: string }
}

function planOf(subscriptions: SubscriptionRow[] | undefined, now: Date): {
  plan: string
  status: string | null
  periodEnd: string | null
} {
  const active = subscriptions?.find(
    (subscription) =>
      subscription.status === 'ACTIVE' &&
      (!subscription.currentPeriodEnd || subscription.currentPeriodEnd > now),
  )
  return {
    plan: active?.plan.key ?? 'FREE',
    status: active?.status ?? null,
    periodEnd: active?.currentPeriodEnd?.toISOString() ?? null,
  }
}

function toView(row: UserRow, subscriptions: SubscriptionRow[], now: Date): AdminUserView {
  const plan = planOf(subscriptions, now)
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    status: row.status,
    emailVerified: row.emailVerifiedAt !== null,
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    plan: plan.plan,
    subscriptionStatus: plan.status,
    currentPeriodEnd: plan.periodEnd,
    counts: {
      jobs: row._count.jobs,
      applications: row._count.applications,
      resumes: row._count.resumeVariants,
    },
    protected: row.id === OWNER_ID,
  }
}

export interface AdminUserFilter {
  query?: string
  status?: AccountStatus
  role?: AccountRole
}

/** Customer list with the plan each account is entitled to right now. */
export async function listAdminUsers(
  db: PrismaClient,
  filter: AdminUserFilter = {},
  now = new Date(),
): Promise<AdminUserView[]> {
  const query = filter.query?.trim()
  const rows = await db.user.findMany({
    where: {
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.role ? { role: filter.role } : {}),
      ...(query
        ? {
            OR: [
              { name: { contains: query } },
              { email: { contains: query } },
              { id: { contains: query } },
            ],
          }
        : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
    select: {
      ...USER_SELECT,
      subscriptions: {
        where: { status: 'ACTIVE' },
        orderBy: { createdAt: 'desc' },
        take: 3,
        select: { status: true, currentPeriodEnd: true, plan: { select: { key: true } } },
      },
    },
  })

  return rows.map((row) => toView(row, row.subscriptions, now))
}

export interface AdminStats {
  total: number
  active: number
  suspended: number
  admins: number
  pro: number
}

export async function adminStats(db: PrismaClient, now = new Date()): Promise<AdminStats> {
  const [total, active, suspended, admins, pro] = await Promise.all([
    db.user.count(),
    db.user.count({ where: { status: 'ACTIVE' } }),
    db.user.count({ where: { status: 'SUSPENDED' } }),
    db.user.count({ where: { role: { in: [...ADMIN_ROLES] } } }),
    db.subscription.count({
      where: {
        status: 'ACTIVE',
        plan: { key: 'PRO' },
        OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gt: now } }],
      },
    }),
  ])
  return { total, active, suspended, admins, pro }
}

function assertNotOwner(targetId: string): void {
  if (targetId === OWNER_ID) {
    throw new HttpError(409, 'The owner account cannot be changed here.')
  }
}

/**
 * Suspend, deactivate or reactivate an account.
 *
 * Any status change bumps `sessionVersion`, so a suspended user is signed out
 * immediately and a reactivated user must sign in again instead of reviving an
 * old token.
 */
export async function setUserStatus(
  db: PrismaClient,
  actorId: string,
  targetId: string,
  status: AccountStatus,
): Promise<AdminUserView> {
  assertNotOwner(targetId)
  if (actorId === targetId) {
    throw new HttpError(400, 'You cannot change your own account status.')
  }
  if (!isAccountStatus(status)) throw new HttpError(400, 'Unknown account status.')

  return db.$transaction(async (tx) => {
    const actor = await tx.user.findUnique({ where: { id: actorId }, select: { id: true, role: true } })
    if (!actor || !isAdminRole(actor.role)) throw new HttpError(403, 'Not allowed.')

    const target = await tx.user.findUnique({
      where: { id: targetId },
      select: { id: true, role: true, status: true },
    })
    if (!target) throw new HttpError(404, 'Account not found.')
    if (target.role === 'SUPER_ADMIN' && !isSuperAdmin(actor)) {
      throw new HttpError(403, 'Only a super admin can change a super admin.')
    }
    if (target.status === status) {
      return loadOne(tx as unknown as PrismaClient, targetId)
    }

    if (isAdminRole(target.role) && status !== 'ACTIVE') {
      const otherAdmins = await tx.user.count({
        where: { role: { in: [...ADMIN_ROLES] }, status: 'ACTIVE', id: { not: targetId } },
      })
      if (otherAdmins === 0) {
        throw new HttpError(409, 'At least one active admin must remain.')
      }
    }

    await tx.user.update({
      where: { id: targetId },
      data: { status, sessionVersion: { increment: 1 } },
    })
    await recordAudit(tx, {
      actorId,
      action: 'user.status_changed',
      targetId,
      detail: { from: target.status, to: status },
    })

    return loadOne(tx as unknown as PrismaClient, targetId)
  })
}

/**
 * Promote a customer to ADMIN or demote an admin back to USER.
 *
 * The last active admin cannot be demoted, and the original owner account is
 * never touched. A role is read from the database on every request, so no
 * session token needs to be reissued.
 */
export async function setUserRole(
  db: PrismaClient,
  actorId: string,
  targetId: string,
  role: AccountRole,
): Promise<AdminUserView> {
  assertNotOwner(targetId)
  if (actorId === targetId) {
    throw new HttpError(400, 'You cannot change your own role.')
  }
  if (!isAccountRole(role)) throw new HttpError(400, 'Unknown role.')

  return db.$transaction(async (tx) => {
    const actor = await tx.user.findUnique({ where: { id: actorId }, select: { id: true, role: true } })
    if (!actor || !isAdminRole(actor.role)) throw new HttpError(403, 'Not allowed.')
    if (!canGrantRole(actor, role)) {
      throw new HttpError(403, 'Only a super admin can grant that role.')
    }

    const target = await tx.user.findUnique({
      where: { id: targetId },
      select: { id: true, role: true, status: true },
    })
    if (!target) throw new HttpError(404, 'Account not found.')
    if (target.role === 'SUPER_ADMIN' && !isSuperAdmin(actor)) {
      throw new HttpError(403, 'Only a super admin can change a super admin.')
    }
    if (target.role === role) {
      return loadOne(tx as unknown as PrismaClient, targetId)
    }

    if (isAdminRole(target.role) && role === 'USER' && target.status === 'ACTIVE') {
      const otherAdmins = await tx.user.count({
        where: { role: { in: [...ADMIN_ROLES] }, status: 'ACTIVE', id: { not: targetId } },
      })
      if (otherAdmins === 0) {
        throw new HttpError(409, 'At least one active admin must remain.')
      }
    }

    await tx.user.update({ where: { id: targetId }, data: { role } })
    await recordAudit(tx, {
      actorId,
      action: 'user.role_changed',
      targetId,
      detail: { from: target.role, to: role },
    })

    return loadOne(tx as unknown as PrismaClient, targetId)
  })
}

async function loadOne(db: PrismaClient, userId: string): Promise<AdminUserView> {
  const row = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      ...USER_SELECT,
      subscriptions: {
        where: { status: 'ACTIVE' },
        orderBy: { createdAt: 'desc' },
        take: 3,
        select: { status: true, currentPeriodEnd: true, plan: { select: { key: true } } },
      },
    },
  })
  return toView(row, row.subscriptions, new Date())
}

export { listAudit }
