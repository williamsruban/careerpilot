import { describe, expect, it } from 'vitest'
import { band, bestScore, blendWithSimilarity, scoreJob, WEIGHTS } from '@/lib/match'
import type { SearchProfileInput, ScoreInput } from '@/lib/match'

const NOW = new Date('2026-11-30T12:00:00Z').getTime()

const search: SearchProfileInput = {
  roleFamily: 'FULLSTACK',
  keywords: ['react', 'node', 'typescript', 'postgresql'],
  locations: ['Chennai', 'Bangalore', 'Remote'],
}

function job(overrides: Partial<ScoreInput> = {}): ScoreInput {
  return {
    title: 'Senior Full Stack Engineer',
    description: 'You will use React, Node and TypeScript against PostgreSQL.',
    location: 'Chennai, India',
    workMode: 'ONSITE',
    roleFamily: 'FULLSTACK',
    postedAt: new Date('2026-11-28T00:00:00Z'),
    ...overrides,
  }
}

describe('scoreJob', () => {
  it('gives a strong, attributable score to a perfect match', () => {
    const result = scoreJob(job(), search, NOW)
    expect(result.scorer).toBe('DETERMINISTIC')
    expect(result.breakdown.role).toBe(WEIGHTS.role)
    expect(result.breakdown.location).toBe(WEIGHTS.location)
    expect(result.breakdown.recency).toBe(10)
    expect(result.score).toBeGreaterThanOrEqual(85)
    expect(result.reasons.length).toBeGreaterThan(2)
  })

  it('never exceeds 100 or drops below 0', () => {
    const high = scoreJob(job(), search, NOW)
    expect(high.score).toBeLessThanOrEqual(100)
    const low = scoreJob(
      job({
        title: 'Accountant',
        description: '',
        location: 'Pune',
        roleFamily: null,
        postedAt: new Date('2025-01-01T00:00:00Z'),
      }),
      search,
      NOW,
    )
    expect(low.score).toBeGreaterThanOrEqual(0)
    expect(low.score).toBeLessThan(30)
  })

  it('penalises a role outside the family', () => {
    const java = scoreJob(job({ title: 'Java Developer', roleFamily: 'JAVA', description: '' }), search, NOW)
    expect(java.breakdown.role).toBe(0)
    expect(java.reasons.some((r) => r.toLowerCase().includes('java'))).toBe(true)
  })

  it('scores recency on a curve', () => {
    const fresh = scoreJob(job({ postedAt: new Date('2026-11-29T00:00:00Z') }), search, NOW)
    const month = scoreJob(job({ postedAt: new Date('2026-11-05T00:00:00Z') }), search, NOW)
    const stale = scoreJob(job({ postedAt: new Date('2026-06-01T00:00:00Z') }), search, NOW)
    expect(fresh.breakdown.recency).toBe(10)
    expect(month.breakdown.recency).toBe(4)
    expect(stale.breakdown.recency).toBe(2)
  })

  it('gives partial recency when the date is missing', () => {
    expect(scoreJob(job({ postedAt: null }), search, NOW).breakdown.recency).toBe(5)
  })

  it('awards location only for a target city', () => {
    expect(scoreJob(job({ location: 'Remote' }), search, NOW).breakdown.location).toBe(20)
    expect(scoreJob(job({ location: 'Pune' }), search, NOW).breakdown.location).toBe(0)
  })

  it('each point is explained in reasons', () => {
    const result = scoreJob(job(), search, NOW)
    for (const reason of result.reasons) expect(reason.length).toBeGreaterThan(10)
  })
})

describe('blendWithSimilarity', () => {
  it('weighs the description at 30% and marks the scorer HYBRID', () => {
    const base = scoreJob(job(), search, NOW)
    const blended = blendWithSimilarity(base, 0.8)
    expect(blended.scorer).toBe('HYBRID')
    expect(blended.breakdown.similarity).toBe(0.8)
    expect(blended.reasons.at(-1)).toContain('embeddings')
    // Deterministic 90 mixed 30/70 with 80 gives 87.
    expect(blended.score).toBe(Math.round(base.score * 0.7 + 80 * 0.3))
  })

  it('clamps a similarity outside 0–1', () => {
    const base = scoreJob(job(), search, NOW)
    expect(blendWithSimilarity(base, 2).score).toBeLessThanOrEqual(100)
    expect(blendWithSimilarity(base, -1).score).toBeGreaterThanOrEqual(0)
  })
})

describe('bestScore and band', () => {
  it('picks the highest score', () => {
    expect(bestScore([{ score: 20 }, { score: 80 }, { score: 55 }])?.score).toBe(80)
    expect(bestScore([])).toBeUndefined()
    expect(bestScore(undefined)).toBeUndefined()
  })

  it('bands scores for the UI', () => {
    expect(band(80).label).toBe('Strong')
    expect(band(60).label).toBe('Worth a look')
    expect(band(40).label).toBe('Long shot')
    expect(band(5).label).toBe('Skip')
  })
})
