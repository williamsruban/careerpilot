import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LOCATIONS,
  detectRoleFamily,
  matchesTarget,
  normalizeLocation,
  normalizeText,
  ROLE_KEYWORDS,
} from '@/lib/normalize'

describe('normalizeLocation', () => {
  it('maps Chennai spellings', () => {
    for (const raw of ['Chennai, India', 'Madras', 'chennai city', 'Chengalpattu, TN']) {
      expect(normalizeLocation(raw).target).toBe('chennai')
    }
  })

  it('maps Bangalore spellings, including Bengaluru', () => {
    for (const raw of ['Bangalore', 'Bengaluru, Karnataka', 'BLR', 'Bengaluru Urban']) {
      expect(normalizeLocation(raw).target).toBe('bangalore')
    }
  })

  it('marks remote correctly and sets work mode', () => {
    const remote = normalizeLocation('Remote - India')
    expect(remote.target).toBe('remote')
    expect(remote.workMode).toBe('REMOTE')

    const wfh = normalizeLocation('Work from home')
    expect(wfh.target).toBe('remote')

    const hybrid = normalizeLocation('Chennai (Hybrid)')
    expect(hybrid.workMode).toBe('HYBRID')
    expect(hybrid.target).toBe('chennai')
  })

  it('returns null for a city that is not a target', () => {
    expect(normalizeLocation('Pune, India').target).toBeNull()
  })

  it('keeps the original string on the result', () => {
    expect(normalizeLocation('  Chennai  ').raw).toBe('  Chennai  ')
  })
})

describe('matchesTarget', () => {
  it('matches a city against the stored aliases', () => {
    expect(matchesTarget('Bengaluru', ['Bangalore'])).toBe(true)
    expect(matchesTarget('Chennai', ['Bangalore'])).toBe(false)
  })

  it('treats any remote spelling as remote', () => {
    expect(matchesTarget('WFH', ['Remote'])).toBe(true)
    expect(matchesTarget('Remote', ['Anywhere'])).toBe(true)
  })

  it('never matches an unlisted location', () => {
    expect(matchesTarget('Pune', ['Chennai', 'Bangalore', 'Remote'])).toBe(false)
  })
})

describe('detectRoleFamily', () => {
  it('separates Java from JavaScript', () => {
    expect(detectRoleFamily('Senior Java Developer')).toBe('JAVA')
    // A frontend role that mentions "javascript" must not become Java.
    expect(
      detectRoleFamily('Frontend Engineer', 'You will write javascript, typescript, react and node all day.'),
    ).toBe('FULLSTACK')
  })

  it('detects full stack from the title', () => {
    expect(detectRoleFamily('Full Stack Engineer')).toBe('FULLSTACK')
    expect(detectRoleFamily('MERN Developer')).toBe('FULLSTACK')
  })

  it('detects Laravel', () => {
    expect(detectRoleFamily('Laravel Developer')).toBe('LARAVEL')
    expect(detectRoleFamily('Backend Engineer', 'PHP, Laravel and Eloquent.')).toBe('LARAVEL')
  })

  it('weights the title more heavily than the body', () => {
    // Java in the title outvotes three React mentions in the body.
    expect(
      detectRoleFamily('Java Engineer', 'We also use react, react.js and next.js somewhere.'),
    ).toBe('JAVA')
  })

  it('returns null when there is no signal', () => {
    expect(detectRoleFamily('Office Manager')).toBeNull()
  })
})

describe('keywords', () => {
  it('covers all three families', () => {
    expect(Object.keys(ROLE_KEYWORDS).sort()).toEqual(['FULLSTACK', 'JAVA', 'LARAVEL'])
    for (const list of Object.values(ROLE_KEYWORDS)) expect(list.length).toBeGreaterThan(5)
  })

  it('has the three default locations', () => {
    expect([...DEFAULT_LOCATIONS]).toEqual(['Chennai', 'Bangalore', 'Remote'])
  })
})

describe('normalizeText', () => {
  it('lowercases and collapses whitespace', () => {
    expect(normalizeText('  Senior   Full\tStack\nEngineer ')).toBe('senior full stack engineer')
  })
})
