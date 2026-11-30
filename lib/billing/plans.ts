/**
 * The single source of truth for pricing and plan entitlements.
 *
 * The database mirrors these rows so Razorpay plan ids and price snapshots can
 * live next to subscriptions, but limits are always read from this file — never
 * from a row a client could influence.
 *
 * Money is stored in paise everywhere (₹199 -> 19900). Env overrides are in
 * rupees because that is how the price is quoted.
 */

export const PLAN_KEYS = ['FREE', 'PRO'] as const
export type PlanKey = (typeof PLAN_KEYS)[number]

export type BillingInterval = 'MONTH' | 'YEAR'

export type AnalyticsTier = 'basic' | 'advanced'
export type AlertTier = 'basic' | 'advanced'

export interface Entitlements {
  /** New roles captured per day, including extension saves. */
  jobsPerDay: number
  /** Resume variants (profiles) the user may keep. */
  resumeProfiles: number
  /** Match analyses requested per day. Automatic scoring on capture is free. */
  resumeMatchPerDay: number
  /** Deterministic or AI-assisted resume/cover-letter tailoring per month. */
  resumeTailoringPerMonth: number
  /** Interview preparation packs per month. */
  interviewPrepPerMonth: number
  analytics: AnalyticsTier
  jobAlerts: AlertTier
}

export const FREE_ENTITLEMENTS: Entitlements = Object.freeze({
  jobsPerDay: 10,
  resumeProfiles: 1,
  resumeMatchPerDay: 10,
  resumeTailoringPerMonth: 2,
  interviewPrepPerMonth: 3,
  analytics: 'basic',
  jobAlerts: 'basic',
})

export const PRO_ENTITLEMENTS: Entitlements = Object.freeze({
  jobsPerDay: 100,
  resumeProfiles: 3,
  resumeMatchPerDay: 100,
  resumeTailoringPerMonth: 50,
  interviewPrepPerMonth: 50,
  analytics: 'advanced',
  jobAlerts: 'advanced',
})

const ENTITLEMENTS: Record<PlanKey, Entitlements> = {
  FREE: FREE_ENTITLEMENTS,
  PRO: PRO_ENTITLEMENTS,
}

export function isPlanKey(value: unknown): value is PlanKey {
  return typeof value === 'string' && (PLAN_KEYS as readonly string[]).includes(value)
}

/** A defensive copy: callers may read limits but cannot change the catalogue. */
export function entitlementsFor(plan: PlanKey): Entitlements {
  return { ...ENTITLEMENTS[plan] }
}

/** Rupee defaults. Env may override them; invalid values fall back silently. */
export const DEFAULT_PRO_PRICES = Object.freeze({ MONTH: 199, YEAR: 1999 })

function rupeesFromEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0) return fallback
  return value
}

/** Current Pro prices in rupees, monthly and annual. */
export function proPrices(): Record<BillingInterval, number> {
  return {
    MONTH: rupeesFromEnv('CAREERPILOT_PRO_MONTHLY_PRICE', DEFAULT_PRO_PRICES.MONTH),
    YEAR: rupeesFromEnv('CAREERPILOT_PRO_YEARLY_PRICE', DEFAULT_PRO_PRICES.YEAR),
  }
}

export interface PlanOffer {
  /** Stable id used by checkout; includes the interval. */
  id: 'FREE' | 'PRO_MONTHLY' | 'PRO_YEARLY'
  plan: PlanKey
  name: string
  interval: BillingInterval
  /** Amount in paise. */
  amount: number
  currency: 'INR'
  entitlements: Entitlements
}

/** The three cards the pricing page renders, in order. */
export function planOffers(): PlanOffer[] {
  const prices = proPrices()
  return [
    {
      id: 'FREE',
      plan: 'FREE',
      name: 'Free',
      interval: 'MONTH',
      amount: 0,
      currency: 'INR',
      entitlements: entitlementsFor('FREE'),
    },
    {
      id: 'PRO_MONTHLY',
      plan: 'PRO',
      name: 'Pro',
      interval: 'MONTH',
      amount: prices.MONTH * 100,
      currency: 'INR',
      entitlements: entitlementsFor('PRO'),
    },
    {
      id: 'PRO_YEARLY',
      plan: 'PRO',
      name: 'Pro',
      interval: 'YEAR',
      amount: prices.YEAR * 100,
      currency: 'INR',
      entitlements: entitlementsFor('PRO'),
    },
  ]
}

/** Percentage saved by paying annually, rounded. Zero when it is not cheaper. */
export function annualSavingPercent(): number {
  const prices = proPrices()
  const fullYear = prices.MONTH * 12
  if (fullYear <= 0 || prices.YEAR >= fullYear) return 0
  return Math.round((1 - prices.YEAR / fullYear) * 100)
}

export function formatInr(paise: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(paise / 100)
}

/** Provider-facing plan identity, e.g. "PRO_MONTH". */
export function providerPlanCode(plan: PlanKey, interval: BillingInterval): string {
  return `${plan}_${interval}`
}
