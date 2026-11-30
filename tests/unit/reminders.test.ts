import { describe, expect, it } from 'vitest'
import {
  FOLLOW_UP_DAYS,
  FOLLOW_UP_TEXT,
  isOverdue,
  nextActionFor,
  PIPELINE_STAGES,
  RESPONDED_STAGES,
  STAGE_LABEL,
  type Stage,
} from '@/lib/reminders'

describe('pipeline stages', () => {
  it('has a label and a follow-up rule for every stage', () => {
    for (const stage of PIPELINE_STAGES) {
      expect(STAGE_LABEL[stage]).toBeTruthy()
      expect(FOLLOW_UP_TEXT[stage]).toBeTruthy()
      expect(stage in FOLLOW_UP_DAYS).toBe(true)
    }
  })

  it('counts only screening, interview and offer as a response', () => {
    expect(RESPONDED_STAGES).toEqual(['SCREENING', 'INTERVIEW', 'OFFER'])
  })
})

describe('nextActionFor', () => {
  const from = new Date('2026-11-30T09:00:00Z')

  it('schedules the documented gap per stage', () => {
    for (const stage of PIPELINE_STAGES) {
      const days = FOLLOW_UP_DAYS[stage]
      if (days === null) {
        expect(nextActionFor(stage, from)).toBeNull()
      } else {
        const next = nextActionFor(stage, from)!
        const diffDays = Math.round((next.getTime() - from.getTime()) / 86_400_000)
        expect(diffDays).toBe(days)
      }
    }
  })

  it('leaves closed stages with no action', () => {
    expect(nextActionFor('REJECTED', from)).toBeNull()
    expect(nextActionFor('WITHDRAWN', from)).toBeNull()
  })

  it('gives applied a week of breathing room', () => {
    expect(FOLLOW_UP_DAYS.APPLIED).toBe(7)
  })
})

describe('isOverdue', () => {
  const now = new Date('2026-11-30T12:00:00Z')

  it('is false for no action and for a future one', () => {
    expect(isOverdue(null, now)).toBe(false)
    expect(isOverdue(undefined, now)).toBe(false)
    expect(isOverdue(new Date('2026-12-02T00:00:00Z'), now)).toBe(false)
  })

  it('is true once the moment has passed', () => {
    expect(isOverdue(new Date('2026-11-29T00:00:00Z'), now)).toBe(true)
  })
})

describe('stage typing', () => {
  it('accepts the documented stage union', () => {
    const stage: Stage = 'PREPARING'
    expect(PIPELINE_STAGES.includes(stage)).toBe(true)
  })
})
