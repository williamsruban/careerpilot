import type { PrismaClient } from '@/generated/client'
import { recordAudit } from '@/lib/audit'
import { HttpError } from '@/lib/http'
import { cancelSubscription } from '@/lib/billing/lifecycle'
import {
  createPlanVersion,
  ensureBaselineVersion,
  latestVersion,
  parseEntitlements,
  validateEntitlements,
} from '@/lib/billing/plan-versions'
import type { BillingInterval, Entitlements, PlanKey } from '@/lib/billing/plans'

/**
 * Super-admin billing administration.
 *
 * A plan row is the catalogue identity; every change to price or limits appends
 * an immutable `PlanVersion`. Existing subscribers keep their snapshot, so an
 * edit here can never silently reprice a paid period.
 */

type Db = PrismaClient

export interface AdminPlan {
  id: string
  key: string
  name: string
  interval: BillingInterval
  amount: number
  currency: string
  active: boolean
  entitlements: Entitlements
  subscriberCount: number
  latestVersion: number
  latestAmount: number
}

export async function listAdminPlans(db: Db): Promise<AdminPlan[]> {
  const plans = await db.plan.findMany({
    orderBy: [{ key: 'asc' }, { interval: 'asc' }],
    include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
  })

  const counts = await db.subscription.groupBy({
    by: ['planId'],
    where: { status: { in: ['ACTIVE', 'PAST_DUE'] } },
    _count: { _all: true },
  })
  const byPlan = new Map(counts.map((row) => [row.planId, row._count._all]))

  return plans.map((plan) => {
    const latest = plan.versions[0]
    return {
      id: plan.id,
      key: plan.key,
      name: plan.name,
      interval: plan.interval,
      amount: plan.amount,
      currency: plan.currency,
      active: plan.active,
      entitlements: parseEntitlements(plan.entitlementsJson) ?? parseEntitlements(latest?.entitlementsJson) ?? {
        jobsPerDay: 0,
        resumeProfiles: 0,
        resumeMatchPerDay: 0,
        resumeTailoringPerMonth: 0,
        interviewPrepPerMonth: 0,
        analytics: 'basic',
        jobAlerts: 'basic',
      },
      subscriberCount: byPlan.get(plan.id) ?? 0,
      latestVersion: latest?.version ?? 0,
      latestAmount: latest?.amount ?? plan.amount,
    }
  })
}

export interface PlanVersionView {
  id: string
  version: number
  amount: number
  currency: string
  active: boolean
  note: string | null
  entitlements: Entitlements | null
  createdAt: string
}

export async function listPlanVersions(db: Db, planId: string): Promise<PlanVersionView[]> {
  const versions = await db.planVersion.findMany({
    where: { planId },
    orderBy: { version: 'desc' },
  })
  return versions.map((version) => ({
    id: version.id,
    version: version.version,
    amount: version.amount,
    currency: version.currency,
    active: version.active,
    note: version.note,
    entitlements: parseEntitlements(version.entitlementsJson),
    createdAt: version.createdAt.toISOString(),
  }))
}

export interface PlanEditInput {
  amount: number
  entitlements: unknown
  note?: string
}

export async function editPlan(
  db: Db,
  actorId: string,
  planId: string,
  input: PlanEditInput,
): Promise<{ versionId: string; version: number; subscribersNotified: number }> {
  const plan = await db.plan.findUnique({ where: { id: planId } })
  if (!plan) throw new HttpError(404, 'No such plan.')
  const entitlements = validateEntitlements(input.entitlements)

  try {
    const result = await createPlanVersion(db, {
      planId,
      amount: input.amount,
      entitlements,
      note: input.note,
      actorId,
    })
    await recordAudit(db, {
      actorId,
      action: 'plan.version_created',
      detail: {
        planId,
        plan: `${plan.key}/${plan.interval}`,
        version: result.version.version,
        amount: input.amount,
        subscribersNotified: result.subscribersNotified,
      },
    })
    return {
      versionId: result.version.id,
      version: result.version.version,
      subscribersNotified: result.subscribersNotified,
    }
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(400, error instanceof Error ? error.message : 'Could not update the plan.')
  }
}

export async function setPlanActive(
  db: Db,
  actorId: string,
  planId: string,
  active: boolean,
): Promise<void> {
  const plan = await db.plan.findUnique({ where: { id: planId } })
  if (!plan) throw new HttpError(404, 'No such plan.')
  await db.plan.update({ where: { id: planId }, data: { active } })
  await recordAudit(db, {
    actorId,
    action: 'plan.active_changed',
    detail: { planId, plan: `${plan.key}/${plan.interval}`, active },
  })
}

export async function ensureAllBaselineVersions(db: Db): Promise<number> {
  const plans = await db.plan.findMany({ select: { id: true } })
  let created = 0
  for (const plan of plans) {
    const before = await latestVersion(db, plan.id)
    if (before) continue
    await ensureBaselineVersion(db, plan.id)
    created += 1
  }
  return created
}

export interface AdminSubscriptionView {
  id: string
  user: { id: string; name: string; email: string | null }
  planKey: string
  planName: string
  interval: BillingInterval
  status: string
  amountSnapshot: number | null
  planVersion: number | null
  currentPeriodStart: string | null
  currentPeriodEnd: string | null
  cancelAtPeriodEnd: boolean
  graceUntil: string | null
  createdAt: string
}

export async function listAdminSubscriptions(
  db: Db,
  options: { status?: string; limit?: number } = {},
): Promise<AdminSubscriptionView[]> {
  const rows = await db.subscription.findMany({
    where: options.status ? { status: options.status as never } : undefined,
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(options.limit ?? 200, 1), 500),
    include: {
      user: { select: { id: true, name: true, email: true } },
      plan: true,
      planVersion: true,
    },
  })

  return rows.map((row) => ({
    id: row.id,
    user: row.user,
    planKey: row.plan.key,
    planName: row.plan.name,
    interval: row.plan.interval,
    status: row.status,
    amountSnapshot: row.amountSnapshot,
    planVersion: row.planVersion?.version ?? null,
    currentPeriodStart: row.currentPeriodStart?.toISOString() ?? null,
    currentPeriodEnd: row.currentPeriodEnd?.toISOString() ?? null,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    graceUntil: row.graceUntil?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }))
}

export interface AdminPaymentView {
  id: string
  user: { id: string; name: string; email: string | null }
  amount: number
  currency: string
  status: string
  providerPaymentId: string
  paidAt: string | null
  createdAt: string
}

export async function listAdminPayments(db: Db, limit = 200): Promise<AdminPaymentView[]> {
  const rows = await db.payment.findMany({
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(limit, 1), 500),
    include: { user: { select: { id: true, name: true, email: true } } },
  })
  return rows.map((row) => ({
    id: row.id,
    user: row.user,
    amount: row.amount,
    currency: row.currency,
    status: row.status,
    providerPaymentId: row.providerPaymentId,
    paidAt: row.paidAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }))
}

export async function adminCancelSubscription(
  db: Db,
  actorId: string,
  subscriptionId: string,
  immediate: boolean,
): Promise<void> {
  const subscription = await db.subscription.findUnique({
    where: { id: subscriptionId },
    select: { userId: true },
  })
  if (!subscription) throw new HttpError(404, 'No such subscription.')
  await cancelSubscription(db, actorId, subscription.userId, { immediate })
  await recordAudit(db, {
    actorId,
    action: 'subscription.cancelled',
    detail: { subscriptionId, immediate },
  })
}

export type { PlanKey }
