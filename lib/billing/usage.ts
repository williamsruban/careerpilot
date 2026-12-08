import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@/generated/client'
import { APP_TIME_ZONE } from '@/lib/format'
import { HttpError } from '@/lib/http'
import { entitlementsFor, isPlanKey, type Entitlements, type PlanKey } from './plans'
import { entitlementsForSubscription } from './plan-versions'

/**
 * Metered features and the window each one resets on.
 *
 * Every feature here exists in the app. Resume upload itself is limited by the
 * `resumeProfiles` row count, not by a counter; tailoring and interview packs
 * are the monthly meters the plans sell.
 */
export const METERED_FEATURES = [
  'jobs',
  'resume_match',
  'resume_tailoring',
  'interview_prep',
] as const
export type MeteredFeature = (typeof METERED_FEATURES)[number]

type Window = 'day' | 'month'

const WINDOW: Record<MeteredFeature, Window> = {
  jobs: 'day',
  resume_match: 'day',
  resume_tailoring: 'month',
  interview_prep: 'month',
}

const LIMIT_KEY: Record<MeteredFeature, keyof Entitlements> = {
  jobs: 'jobsPerDay',
  resume_match: 'resumeMatchPerDay',
  resume_tailoring: 'resumeTailoringPerMonth',
  interview_prep: 'interviewPrepPerMonth',
}

const FEATURE_LABEL: Record<MeteredFeature, string> = {
  jobs: 'job captures',
  resume_match: 'match analyses',
  resume_tailoring: 'resume tailorings',
  interview_prep: 'interview prep packs',
}

/** Local calendar day ("2026-12-01") or month ("2026-12") in the app timezone. */
export function periodFor(window: Window, at = new Date(), timeZone = APP_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  const day = `${get('year')}-${get('month')}-${get('day')}`
  return window === 'day' ? day : day.slice(0, 7)
}

/** The plan a user is actually entitled to right now. Expired means Free. */
export async function activePlan(
  db: PrismaClient,
  userId: string,
  now = new Date(),
): Promise<PlanKey> {
  const subscription = await db.subscription.findFirst({
    where: {
      userId,
      OR: [
        {
          status: 'ACTIVE',
          OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gt: now } }],
        },
        // A failed renewal keeps the previous entitlements during grace.
        { status: 'PAST_DUE', graceUntil: { gt: now } },
      ],
    },
    include: { plan: true, planVersion: true },
    orderBy: { createdAt: 'desc' },
  })

  const key = subscription?.plan?.key
  return (isPlanKey(key) ? key : key || 'FREE') as PlanKey
}

export async function entitlementsForUser(
  db: PrismaClient,
  userId: string,
  now = new Date(),
): Promise<{ plan: PlanKey; entitlements: Entitlements }> {
  const subscription = await db.subscription.findFirst({
    where: {
      userId,
      OR: [
        {
          status: 'ACTIVE',
          OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gt: now } }],
        },
        { status: 'PAST_DUE', graceUntil: { gt: now } },
      ],
    },
    include: { plan: true, planVersion: true },
    orderBy: { createdAt: 'desc' },
  })

  const key = subscription?.plan.key
  const plan = (isPlanKey(key) ? key : key || 'FREE') as PlanKey
  if (!subscription) return { plan, entitlements: entitlementsFor('FREE') }

  return {
    plan,
    // The version snapshot is authoritative: an admin price/limit change must
    // never alter a period the customer has already paid for.
    entitlements: entitlementsForSubscription(subscription.plan.key, subscription.planVersion?.entitlementsJson),
  }
}

export interface UsageSnapshot {
  feature: MeteredFeature
  window: Window
  period: string
  used: number
  limit: number
  remaining: number
  plan: PlanKey
}

/** Read-only snapshot for dashboards. Does not change the counter. */
export async function getUsage(
  db: PrismaClient,
  userId: string,
  feature: MeteredFeature,
  now = new Date(),
): Promise<UsageSnapshot> {
  const window = WINDOW[feature]
  const period = periodFor(window, now)
  const { plan, entitlements } = await entitlementsForUser(db, userId, now)
  const limit = entitlements[LIMIT_KEY[feature]] as number
  const row = await db.usageTracking.findUnique({
    where: { userId_featureKey_usagePeriod: { userId, featureKey: feature, usagePeriod: period } },
  })
  const used = row?.usageCount ?? 0
  return { feature, window, period, used, limit, remaining: Math.max(0, limit - used), plan }
}

export interface Reservation {
  feature: MeteredFeature
  window: Window
  period: string
  limit: number
  plan: PlanKey
  /** Refund the reservation if the operation fails before it does anything. */
  release: () => Promise<void>
}

/**
 * Atomically take one unit of a metered feature.
 *
 * The conditional upsert is the whole guarantee: two concurrent requests can
 * never push the counter past the limit, on SQLite or libSQL. If the operation
 * then fails, `release()` puts the unit back so failed work is not charged.
 */
export async function reserve(
  db: PrismaClient,
  userId: string,
  feature: MeteredFeature,
  now = new Date(),
): Promise<Reservation> {
  const window = WINDOW[feature]
  const period = periodFor(window, now)
  const { plan, entitlements } = await entitlementsForUser(db, userId, now)
  const limit = entitlements[LIMIT_KEY[feature]] as number

  const changed = await db.$executeRaw`
    INSERT INTO "UsageTracking" ("id", "userId", "featureKey", "usagePeriod", "usageCount", "updatedAt")
    VALUES (${randomUUID()}, ${userId}, ${feature}, ${period}, 1, ${now.toISOString()})
    ON CONFLICT ("userId", "featureKey", "usagePeriod")
    DO UPDATE SET
      "usageCount" = "UsageTracking"."usageCount" + 1,
      "updatedAt" = excluded."updatedAt"
    WHERE "UsageTracking"."usageCount" < ${limit}
  `

  if (Number(changed) === 0) {
    const row = await db.usageTracking.findUnique({
      where: { userId_featureKey_usagePeriod: { userId, featureKey: feature, usagePeriod: period } },
    })
    const used = row?.usageCount ?? limit
    throw new HttpError(402, `${limit} ${FEATURE_LABEL[feature]} a ${window} is the ${plan} limit.`, {
      code: 'UPGRADE_REQUIRED',
      feature,
      plan,
      window,
      period,
      used,
      limit,
    })
  }

  const release = async () => {
    await db.$executeRaw`
      UPDATE "UsageTracking"
      SET "usageCount" = CASE WHEN "usageCount" > 0 THEN "usageCount" - 1 ELSE 0 END,
          "updatedAt" = ${new Date().toISOString()}
      WHERE "userId" = ${userId} AND "featureKey" = ${feature} AND "usagePeriod" = ${period}
    `
  }

  return { feature, window, period, limit, plan, release }
}

/**
 * Reserve, run, and refund on failure. Throws the 402 before any work happens.
 */
export async function withUsage<T>(
  db: PrismaClient,
  userId: string,
  feature: MeteredFeature,
  run: () => Promise<T>,
): Promise<T> {
  const reservation = await reserve(db, userId, feature)
  try {
    return await run()
  } catch (error) {
    await reservation.release()
    throw error
  }
}
