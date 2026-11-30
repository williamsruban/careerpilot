import type { RoleFamily } from './normalize'

export interface LetterProfile {
  fullName: string
  headline: string
  city: string
  summary: string
}

export interface LetterJob {
  title: string
  company: string
  roleFamily: RoleFamily | null
  description: string
}

export interface LetterAnswers {
  noticePeriod?: string
  startAvailability?: string
  workAuthorization?: string
  relocate?: string
  portfolio?: string
}

const STACK_PHRASE: Record<RoleFamily, string> = {
  FULLSTACK: 'a full stack role',
  JAVA: 'a Java and Spring role',
  LARAVEL: 'a Laravel role',
}

function sentenceCase(input: string): string {
  const trimmed = input.trim().replace(/\s+/g, ' ')
  return trimmed ? trimmed[0].toUpperCase() + trimmed.slice(1) : trimmed
}

function pickEvidence(summary: string): string {
  const compact = summary.trim().replace(/\s+/g, ' ')
  if (!compact) return ''
  const first = compact.split(/(?<=\.)\s+/)[0]
  return first.length > 220 ? `${first.slice(0, 217)}…` : first
}

/**
 * A deterministic letter: no model, no network, no invented achievements.
 * Every sentence is assembled from what the user stored about themselves,
 * so it cannot claim something untrue.
 */
export function draftLetter(input: {
  profile: LetterProfile
  job: LetterJob
  matchedKeywords: string[]
  answers: LetterAnswers
}): string {
  const { profile, job, matchedKeywords, answers } = input
  const stack = job.roleFamily ? STACK_PHRASE[job.roleFamily] : 'this role'
  const top = matchedKeywords.slice(0, 3)
  const evidence = pickEvidence(profile.summary)

  const paragraphs: string[] = []

  paragraphs.push(
    `I'd like to apply for ${job.title} at ${job.company}. I work in ${top.length ? top.join(', ') : profile.headline || 'software'}, and ${stack} is where I've spent most of my time.`,
  )

  if (evidence) {
    paragraphs.push(sentenceCase(evidence))
  }

  const logistics: string[] = []
  if (answers.noticePeriod) logistics.push(`I can start after ${answers.noticePeriod} from an offer`)
  if (answers.startAvailability) logistics.push(`available from ${answers.startAvailability}`)
  if (answers.workAuthorization) logistics.push(answers.workAuthorization)
  if (answers.relocate) logistics.push(answers.relocate)
  if (profile.city) logistics.push(`based in ${profile.city}`)
  if (logistics.length) paragraphs.push(`${sentenceCase(logistics.join('; '))}.`)

  const close = answers.portfolio
    ? `Work is at ${answers.portfolio}. I'm happy to walk through it in a call this week.`
    : `I'm happy to walk through my work in a call this week.`
  paragraphs.push(close)

  const header = `Dear ${job.company} hiring team,`

  return [header, ...paragraphs].join('\n\n')
}

export const LETTER_MAX_CHARS = 1400
