import { describe, expect, it } from 'vitest'
import { todayLabel } from '@/lib/format'

/**
 * The overview used to format "today" in the server's time zone. Vercel runs
 * in UTC, so from 00:00 to 05:30 IST the page labelled itself with yesterday.
 */
describe('todayLabel', () => {
  const justAfterMidnightIst = new Date('2026-11-30T19:00:00.000Z') // 00:30 IST, 1 Dec

  it('uses the owner time zone, not the server one', () => {
    expect(todayLabel(justAfterMidnightIst, 'Asia/Kolkata')).toBe('Tuesday 1 December')
    expect(todayLabel(justAfterMidnightIst, 'UTC')).toBe('Monday 30 November')
  })

  it('keeps the same day through the IST evening', () => {
    expect(todayLabel(new Date('2026-12-01T17:45:00.000Z'), 'Asia/Kolkata')).toBe('Tuesday 1 December')
  })

  it('rolls over at IST midnight', () => {
    expect(todayLabel(new Date('2026-12-01T18:29:00.000Z'), 'Asia/Kolkata')).toBe('Tuesday 1 December')
    expect(todayLabel(new Date('2026-12-01T18:31:00.000Z'), 'Asia/Kolkata')).toBe('Wednesday 2 December')
  })
})
