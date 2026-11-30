import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  FREE_ENTITLEMENTS,
  PRO_ENTITLEMENTS,
  annualSavingPercent,
  entitlementsFor,
  formatInr,
  isPlanKey,
  planOffers,
  proPrices,
  providerPlanCode,
} from '@/lib/billing/plans'

/**
 * The limits are a promise to customers and the only thing the server trusts.
 * These tests pin the published numbers and the env-override behaviour.
 */

const PRICE_VARS = ['CAREERPILOT_PRO_MONTHLY_PRICE', 'CAREERPILOT_PRO_YEARLY_PRICE']
let saved: Record<string, string | undefined> = {}

beforeEach(() => {
  saved = Object.fromEntries(PRICE_VARS.map((name) => [name, process.env[name]]))
  for (const name of PRICE_VARS) delete process.env[name]
})

afterEach(() => {
  for (const name of PRICE_VARS) {
    const value = saved[name]
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

describe('plan entitlements', () => {
  it('publishes the free limits from the brief', () => {
    expect(FREE_ENTITLEMENTS).toMatchObject({
      jobsPerDay: 10,
      resumeProfiles: 1,
      resumeMatchPerDay: 10,
      resumeTailoringPerMonth: 2,
      interviewPrepPerMonth: 3,
      analytics: 'basic',
      jobAlerts: 'basic',
    })
  })

  it('publishes the pro limits from the brief', () => {
    expect(PRO_ENTITLEMENTS).toMatchObject({
      jobsPerDay: 100,
      resumeProfiles: 3,
      resumeMatchPerDay: 100,
      resumeTailoringPerMonth: 50,
      interviewPrepPerMonth: 50,
      analytics: 'advanced',
      jobAlerts: 'advanced',
    })
  })

  it('never advertises unlimited usage', () => {
    for (const plan of [FREE_ENTITLEMENTS, PRO_ENTITLEMENTS]) {
      for (const [key, value] of Object.entries(plan)) {
        if (typeof value !== 'number') continue
        expect(Number.isFinite(value)).toBe(true)
        expect(value).toBeGreaterThan(0)
        expect(value).toBeLessThanOrEqual(10_000)
      }
    }
  })

  it('gives pro at least as much of everything numeric', () => {
    for (const key of ['jobsPerDay', 'resumeProfiles', 'resumeMatchPerDay', 'resumeTailoringPerMonth', 'interviewPrepPerMonth'] as const) {
      expect(PRO_ENTITLEMENTS[key]).toBeGreaterThanOrEqual(FREE_ENTITLEMENTS[key])
    }
  })

  it('hands out a copy so callers cannot mutate the catalogue', () => {
    const limits = entitlementsFor('FREE')
    limits.jobsPerDay = 9999
    expect(FREE_ENTITLEMENTS.jobsPerDay).toBe(10)
  })

  it('rejects plan names a client might invent', () => {
    expect(isPlanKey('FREE')).toBe(true)
    expect(isPlanKey('PRO')).toBe(true)
    expect(isPlanKey('pro')).toBe(false)
    expect(isPlanKey('PRO_MAX')).toBe(false)
    expect(isPlanKey(null)).toBe(false)
  })
})

describe('plan offers', () => {
  it('renders free, monthly pro and yearly pro in order', () => {
    const offers = planOffers()
    expect(offers.map((offer) => offer.id)).toEqual(['FREE', 'PRO_MONTHLY', 'PRO_YEARLY'])
    expect(offers.map((offer) => offer.amount)).toEqual([0, 19_900, 199_900])
  })

  it('uses rupee env overrides, converting to paise once', () => {
    process.env.CAREERPILOT_PRO_MONTHLY_PRICE = '249'
    process.env.CAREERPILOT_PRO_YEARLY_PRICE = '2399'
    expect(proPrices()).toEqual({ MONTH: 249, YEAR: 2399 })
    const offers = planOffers()
    expect(offers[1].amount).toBe(24_900)
    expect(offers[2].amount).toBe(239_900)
  })

  it('ignores malformed or negative overrides instead of breaking the page', () => {
    process.env.CAREERPILOT_PRO_MONTHLY_PRICE = 'abc'
    process.env.CAREERPILOT_PRO_YEARLY_PRICE = '-1'
    expect(proPrices()).toEqual({ MONTH: 199, YEAR: 1999 })

    process.env.CAREERPILOT_PRO_MONTHLY_PRICE = '99.5'
    delete process.env.CAREERPILOT_PRO_YEARLY_PRICE
    expect(proPrices()).toEqual({ MONTH: 199, YEAR: 1999 })
  })

  it('reports the annual saving without going negative', () => {
    expect(annualSavingPercent()).toBe(16)

    process.env.CAREERPILOT_PRO_MONTHLY_PRICE = '100'
    process.env.CAREERPILOT_PRO_YEARLY_PRICE = '2000'
    expect(annualSavingPercent()).toBe(0)
  })

  it('formats paise as whole rupees', () => {
    expect(formatInr(19_900)).toContain('199')
    expect(formatInr(0)).toContain('0')
  })

  it('gives each provider plan a stable code', () => {
    expect(providerPlanCode('PRO', 'MONTH')).toBe('PRO_MONTH')
    expect(providerPlanCode('PRO', 'YEAR')).toBe('PRO_YEAR')
  })
})
