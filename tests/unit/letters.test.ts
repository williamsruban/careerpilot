import { describe, expect, it } from 'vitest'
import { draftLetter, LETTER_MAX_CHARS, type LetterAnswers } from '@/lib/letters'
import type { RoleFamily } from '@/lib/normalize'

const profile = {
  fullName: 'Asha Menon',
  headline: 'Full stack engineer',
  city: 'Chennai',
  summary:
    'I have spent seven years building payment systems. I care about small, reviewable changes and tests that earn their keep.',
}

const answers: LetterAnswers = {
  noticePeriod: '30 days',
  startAvailability: 'March 2027',
  workAuthorization: 'Indian citizen, no sponsorship needed',
  relocate: 'Open to Chennai and Bengaluru',
  portfolio: 'https://asha.dev',
}

function lettersFor(family: RoleFamily | null): string {
  return draftLetter({
    profile,
    job: {
      title: family === 'JAVA' ? 'Java Engineer' : family === 'LARAVEL' ? 'Laravel Engineer' : 'Full Stack Engineer',
      company: 'Kavery Logistics',
      roleFamily: family,
      description: 'We use React and Node.',
    },
    matchedKeywords: ['react', 'node', 'typescript'],
    answers,
  })
}

describe('draftLetter', () => {
  it('only uses facts that were stored about the person', () => {
    const letter = lettersFor('FULLSTACK')
    expect(letter).toContain('Kavery Logistics hiring team')
    expect(letter).toContain('Full Stack Engineer')
    expect(letter).toContain('react, node, typescript')
    // The summary sentence, capitalised.
    expect(letter).toContain('I have spent seven years building payment systems.')
    // Logistics from the vault, nothing invented.
    expect(letter).toContain('30 days')
    expect(letter).toContain('March 2027')
    expect(letter).toContain('based in Chennai')
    expect(letter).toContain('https://asha.dev')
  })

  it('names the right stack per family', () => {
    expect(lettersFor('JAVA')).toContain('Java and Spring')
    expect(lettersFor('LARAVEL')).toContain('Laravel')
    expect(lettersFor(null)).toContain('this role')
  })

  it('falls back to the headline when there are no matched keywords', () => {
    const letter = draftLetter({
      profile,
      job: { title: 'Engineer', company: 'Acme', roleFamily: 'FULLSTACK', description: '' },
      matchedKeywords: [],
      answers: {},
    })
    expect(letter.toLowerCase()).toContain('full stack engineer')
  })

  it('omits the portfolio line when there is no portfolio', () => {
    const letter = draftLetter({
      profile,
      job: { title: 'Engineer', company: 'Acme', roleFamily: 'FULLSTACK', description: '' },
      matchedKeywords: ['react'],
      answers: { ...answers, portfolio: '' },
    })
    expect(letter).not.toContain('Work is at')
    expect(letter).toContain('walk through my work')
  })

  it('stays under the sendable length for a normal profile', () => {
    expect(lettersFor('FULLSTACK').length).toBeLessThan(LETTER_MAX_CHARS)
  })

  it('truncates a runaway summary to one short sentence', () => {
    const long = profiler('x'.repeat(500))
    const letter = draftLetter({
      profile: long,
      job: { title: 'Engineer', company: 'Acme', roleFamily: 'FULLSTACK', description: '' },
      matchedKeywords: ['react'],
      answers: {},
    })
    expect(letter).toContain('…')
  })
})

function profiler(summary: string) {
  return { ...profile, summary }
}
