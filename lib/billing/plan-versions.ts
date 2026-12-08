import type { PrismaClient } from '@/generated/client'
import {
  entitlementsFor,
  isPlanKey,
  planOffers,
  type BillingInterval,
  type Entitlements,
} from './plans'

/**
 * Versioned plans.
 *
 * `Plan` is the catalogue identity (key + interval); `PlanVersion` is an
 * immutable price/entitlement snapshot. Editing a plan appends a version so a
 * subscription that already paid for a period keeps exactly what it bought.
 * New checkouts only ever reference the currently active version.
 */

export const MAX_PLAN_AMOUNT_PAISE = 10_000_000
export const PLAN_KEY_RE = /^[A-Z][A-Z0-9_]{1,23}$/

type Db = PrismaClient

export interface PlanVersionRow {
  id: string
  planId: string
  version: number
  amount: number
  currency: string
  entitlementsJson: string
  active: boolean
  note: string | null
  createdById: string | null
  createdAt: Date
}

/** Validates a stored snapshot; null means the caller should fall back. */
export function parseEntitlements(json: string | null | undefined): Entitlements | null {
  if (!json) return null
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>

  const numbers = ['jobsPerDay', 'resumeProfiles', 'resumeMatchPerDay', 'resumeTailoringPerMonth', 'interviewPrepPerMonth'] as const
  const out: Partial<Record<(typeof numbers)[number], number>> = {}
  for (const key of numbers) {
    const item = value[key]
    if (typeof item !== 'number' || !Number.isInteger(item) || item < 0 || item > 1_000_000) return null
    out[key] = item
  }
  const analytics = value.analytics
  const jobAlerts = value.jobAlerts
  if (analytics !== 'basic' && analytics !== 'advanced') return null
  if (jobAlerts !== 'basic' && jobAlerts !== 'advanced') return null

  return {
    jobsPerDay: out.jobsPerDay!,
    resumeProfiles: out.resumeProfiles!,
    resumeMatchPerDay: out.resumeMatchPerDay!,
    resumeTailoringPerMonth: out.resumeTailoringPerMonth!,
    interviewPrepPerMonth: out.interviewPrepPerMonth!,
    analytics,
    jobAlerts,
  }
}

export function validateEntitlements(value: unknown): Entitlements {
  const parsed = parseEntitlements(JSON.stringify(value ?? null))
  if (!parsed) throw new Error('Feature limits are invalid.')
  return parsed
}

/** Amounts are paise. Zero is allowed for a free plan, never negative. */
export function isValidAmount(amount: number): boolean {
  return Number.isInteger(amount) && amount >= 0 && amount <= MAX_PLAN_AMOUNT_PAISE
}

export async function latestVersion(
  db: Db,
  planId: string,
): Promise<PlanVersionRow | null> {
  return db.planVersion.findFirst({
    where: { planId },
    orderBy: { version: 'desc' },
  })
}

/** The only version a new checkout may quote. */
export async function activeVersion(
  db: Db,
  planId: string,
): Promise<PlanVersionRow | null> {
  return db.planVersion.findFirst({
    where: { planId, active: true },
    orderBy: { version: 'desc' },
  })
}

/**
 * Bootstrap helper: creates version 1 from the catalogue price when a plan has
 * no versions yet. Re-running it never creates a duplicate and never changes an
 * existing price.
 */
export async function ensureBaselineVersion(db: Db, planId: string): Promise<PlanVersionRow> {
  const existing = await latestVersion(db, planId)
  if (existing) return existing

  const plan = await db.plan.findUnique({ where: { id: planId } })
  if (!plan) throw new Error('Plan not found.')

  return db.planVersion.create({
    data: {
      planId: plan.id,
      version: 1,
      amount: plan.amount,
      currency: plan.currency,
      entitlementsJson: plan.entitlementsJson,
      active: true,
      note: 'Initial version',
    },
  })
}

/**
 * Appends a version and makes it the only one offered to new subscribers.
 *
 * Existing subscriptions are not moved. They keep referencing the old version
 * (or fall back to the plan for pre-version rows), so a price change cannot
 * alter a period that has already been paid for. Each affected subscriber gets
 * a notice with the date the new price would apply.
 */
export async function createPlanVersion(
  db: Db,
  input: {
    planId: string
    amount: number
    entitlements: Entitlements
    note?: string
    actorId: string
    now?: Date
  },
): Promise<{ version: PlanVersionRow; subscribersNotified: number }> {
  if (!isValidAmount(input.amount)) throw new Error('Amount must be paise between 0 and 1,00,000.')
  const entitlementsJson = JSON.stringify(input.entitlements)
  const now = input.now ?? new Date()

  return db.$transaction(async (tx) => {
    const plan = await tx.plan.findUnique({ where: { id: input.planId } })
    if (!plan) throw new Error('Plan not found.')

    const latest = await tx.planVersion.findFirst({
      where: { planId: plan.id },
      orderBy: { version: 'desc' },
    })
    const version = (latest?.version ?? 0) + 1

    await tx.planVersion.updateMany({ where: { planId: plan.id, active: true }, data: { active: false } })
    const created = await tx.planVersion.create({
      data: {
        planId: plan.id,
        version,
        amount: input.amount,
        currency: plan.currency,
        entitlementsJson,
        active: true,
        note: input.note?.slice(0, 200) ?? null,
        createdById: input.actorId,
      },
    })

    // The plan row mirrors the latest price for display and legacy code paths.
    await tx.plan.update({
      where: { id: plan.id },
      data: { amount: input.amount, entitlementsJson, active: plan.active },
    })

    const subscribers = await tx.subscription.findMany({
      where: {
        planId: plan.id,
        status: { in: ['ACTIVE', 'PAST_DUE'] },
      },
      select: { id: true, userId: true, currentPeriodEnd: true },
    })

    for (const subscriber of subscribers) {
      const effectiveAt = subscriber.currentPeriodEnd ?? now
      await tx.subscriptionEvent.create({
        data: {
          subscriptionId: subscriber.id,
          userId: subscriber.userId,
          kind: 'PLAN_NOTICE',
          detailJson: JSON.stringify({
            planVersion: version,
            previousVersion: latest?.version ?? null,
            amount: input.amount,
            effectiveAt: effectiveAt.toISOString(),
            note: 'The new price applies only when you choose to renew.',
          }),
          createdAt: now,
        },
      })
      await tx.notification.upsert({
        where: { userId_dedupeKey: { userId: subscriber.userId, dedupeKey: `plan-notice:${plan.id}:${version}:${subscriber.id}` } },
        create: {
          userId: subscriber.userId,
          kind: 'billing.plan_changed',
          title: `${plan.name} pricing updated`,
          body: `New price from your next renewal: ${(input.amount / 100).toLocaleString('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })}. Your current period is unchanged.`,
          href: '/subscription',
          dedupeKey: `plan-notice:${plan.id}:${version}:${subscriber.id}`,
        },
        update: {},
      })
    }

    return { version: created, subscribersNotified: subscribers.length }
  })
}

export interface PublicOffer {
  id: string
  planKey: string
  name: string
  interval: BillingInterval
  amount: number
  currency: string
  entitlements: Entitlements
  planVersionId: string | null
}

/**
 * The pricing cards: Free plus every active paid plan version.
 *
 * Falls back to the code catalogue when the plan tables have not been seeded
 * yet, so a fresh install still renders a working pricing page.
 */
export async function publicPlanOffers(db: Db): Promise<PublicOffer[]> {
  const free: PublicOffer = {
    id: 'FREE',
    planKey: 'FREE',
    name: 'Free',
    interval: 'MONTH',
    amount: 0,
    currency: 'INR',
    entitlements: entitlementsFor('FREE'),
    planVersionId: null,
  }

  const versions = await db.planVersion.findMany({
    where: { active: true, plan: { active: true } },
    include: { plan: true },
    orderBy: [{ plan: { key: 'asc' } }, { plan: { interval: 'asc' } }],
  })

  const paid: PublicOffer[] = []
  for (const version of versions) {
    if (version.amount <= 0) continue
    const entitlements = parseEntitlements(version.entitlementsJson)
    if (!entitlements) continue
    paid.push({
      id: `${version.plan.key}_${version.plan.interval}_v${version.version}`,
      planKey: version.plan.key,
      name: version.plan.name,
      interval: version.plan.interval,
      amount: version.amount,
      currency: version.currency,
      entitlements,
      planVersionId: version.id,
    })
  }

  if (paid.length > 0) return [free, ...paid]

  // No database versions yet: show the catalogue so checkout still works.
  return [
    free,
    ...planOffers()
      .filter((offer) => offer.plan !== 'FREE')
      .map((offer) => ({
        id: offer.id,
        planKey: offer.plan,
        name: offer.name,
        interval: offer.interval,
        amount: offer.amount,
        currency: offer.currency,
        entitlements: offer.entitlements,
        planVersionId: null,
      })),
  ]
}

/** Entitlements a subscription is actually entitled to for its current period. */
export function entitlementsForSubscription(
  planKey: string,
  versionJson: string | null | undefined,
): Entitlements {
  const snapshot = parseEntitlements(versionJson)
  if (snapshot) return snapshot
  return entitlementsFor(isPlanKey(planKey) ? planKey : 'FREE')
}
