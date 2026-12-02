import { describe, expect, it } from 'vitest'
import { buildAlertCandidates } from '@/lib/alerts'

/**
 * Alerts are computed from the user's own rows. The generator is pure, so the
 * important properties are testable without a database: plan gating, dedupe
 * keys, and the order in which things surface.
 */

const NOW = new Date('2026-12-02T00:00:00Z')
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000)
const daysAhead = (days: number) => new Date(NOW.getTime() + days * 86_400_000)

const dueApplication = {
  id: 'app-due',
  status: 'APPLIED',
  nextActionAt: daysAgo(1),
  updatedAt: daysAgo(2),
  job: { id: 'job-1', title: 'Full Stack Engineer', company: 'Kavery' },
}

const soonApplication = {
  id: 'app-soon',
  status: 'SCREENING',
  nextActionAt: daysAhead(2),
  updatedAt: daysAgo(1),
  job: { id: 'job-2', title: 'Java Engineer', company: 'Nilgiri' },
}

const staleApplication = {
  id: 'app-stale',
  status: 'APPLIED',
  nextActionAt: null,
  updatedAt: daysAgo(20),
  job: { id: 'job-3', title: 'Laravel Engineer', company: 'Coastal' },
}

const closedApplication = {
  id: 'app-closed',
  status: 'REJECTED',
  nextActionAt: daysAgo(4),
  updatedAt: daysAgo(30),
  job: { id: 'job-4', title: 'Rejected role', company: 'Closed' },
}

const highMatchJob = {
  id: 'job-high',
  title: 'Senior Full Stack Engineer',
  company: 'Peak',
  capturedAt: daysAgo(2),
  bestScore: 82,
  hasApplication: false,
}

describe('buildAlertCandidates', () => {
  it('raises deadline, soon and stale alerts on the basic plan', () => {
    const alerts = buildAlertCandidates({
      applications: [dueApplication, soonApplication, staleApplication, closedApplication],
      jobs: [highMatchJob],
      now: NOW,
      includeAdvanced: false,
    })

    const kinds = alerts.map((alert) => alert.kind)
    expect(kinds).toContain('DEADLINE_DUE')
    expect(kinds).toContain('DEADLINE_SOON')
    expect(kinds).toContain('STALE_APPLICATION')
    expect(kinds).not.toContain('HIGH_MATCH_JOB')
  })

  it('never raises an alert for a closed application', () => {
    const alerts = buildAlertCandidates({
      applications: [closedApplication],
      jobs: [],
      now: NOW,
      includeAdvanced: true,
    })
    expect(alerts).toHaveLength(0)
  })

  it('adds strong-match suggestions only on the advanced plan', () => {
    const basic = buildAlertCandidates({
      applications: [],
      jobs: [highMatchJob],
      now: NOW,
      includeAdvanced: false,
    })
    const advanced = buildAlertCandidates({
      applications: [],
      jobs: [highMatchJob],
      now: NOW,
      includeAdvanced: true,
    })

    expect(basic).toHaveLength(0)
    expect(advanced).toHaveLength(1)
    expect(advanced[0]).toMatchObject({ kind: 'HIGH_MATCH_JOB', advanced: true })
  })

  it('ignores low scores, tracked jobs and old captures', () => {
    const alerts = buildAlertCandidates({
      applications: [],
      jobs: [
        { ...highMatchJob, id: 'low', bestScore: 40 },
        { ...highMatchJob, id: 'tracked', hasApplication: true },
        { ...highMatchJob, id: 'old', capturedAt: daysAgo(60) },
        { ...highMatchJob, id: 'unscored', bestScore: null },
      ],
      now: NOW,
      includeAdvanced: true,
    })
    expect(alerts).toHaveLength(0)
  })

  it('keeps dedupe keys stable across regenerations', () => {
    const once = buildAlertCandidates({
      applications: [dueApplication, staleApplication],
      jobs: [],
      now: NOW,
      includeAdvanced: false,
    })
    const twice = buildAlertCandidates({
      applications: [dueApplication, staleApplication],
      jobs: [],
      now: new Date(NOW.getTime() + 60_000),
      includeAdvanced: false,
    })

    expect(once.map((alert) => alert.dedupeKey)).toEqual(twice.map((alert) => alert.dedupeKey))
  })

  it('sorts the most urgent deadline first', () => {
    const alerts = buildAlertCandidates({
      applications: [soonApplication, dueApplication, staleApplication],
      jobs: [highMatchJob],
      now: NOW,
      includeAdvanced: true,
    })
    expect(alerts[0].kind).toBe('DEADLINE_DUE')
    expect(alerts[1].kind).toBe('DEADLINE_SOON')
  })

  it('links every alert back to the job it is about', () => {
    const alerts = buildAlertCandidates({
      applications: [dueApplication],
      jobs: [],
      now: NOW,
      includeAdvanced: false,
    })
    expect(alerts[0].href).toBe('/jobs/job-1')
  })
})
