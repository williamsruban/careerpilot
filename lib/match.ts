import {
  ROLE_KEYWORDS,
  detectRoleFamily,
  matchesTarget,
  normalizeLocation,
  type RoleFamily,
  type WorkMode,
} from './normalize'

export interface ScoreInput {
  title: string
  description?: string
  location: string
  workMode: WorkMode
  roleFamily?: RoleFamily | null
  postedAt?: Date | null
}

export interface SearchProfileInput {
  roleFamily: RoleFamily
  keywords: string[]
  locations: string[]
}

export interface ScoreBreakdown {
  role: number
  skills: number
  location: number
  recency: number
  /** 0–1 cosine similarity, or null when embeddings were not used. */
  similarity: number | null
}

export interface ScoreResult {
  score: number
  scorer: 'DETERMINISTIC' | 'HYBRID'
  breakdown: ScoreBreakdown
  reasons: string[]
}

export const WEIGHTS = { role: 40, skills: 30, location: 20, recency: 10 } as const

const LABEL: Record<RoleFamily, string> = {
  FULLSTACK: 'full stack',
  JAVA: 'Java',
  LARAVEL: 'Laravel',
}

function hits(text: string, keywords: string[]): string[] {
  const found: string[] = []
  for (const keyword of keywords) {
    if (keyword && text.includes(keyword.toLowerCase())) found.push(keyword)
  }
  return found
}

function recencyPoints(postedAt: Date | null | undefined, now: number): { points: number; detail: string } {
  if (!postedAt) return { points: 5, detail: 'No posting date given' }
  const days = (now - postedAt.getTime()) / 86_400_000
  if (days <= 7) return { points: 10, detail: 'Posted this week' }
  if (days <= 14) return { points: 7, detail: `Posted ${Math.floor(days)} days ago` }
  if (days <= 30) return { points: 4, detail: `Posted ${Math.floor(days)} days ago` }
  return { points: 2, detail: `Posted ${Math.floor(days)} days ago, likely stale` }
}

/**
 * Deterministic scorer. Every point is attributable to a sentence in
 * `reasons`, which is the part people actually use.
 */
export function scoreJob(job: ScoreInput, profile: SearchProfileInput, now = Date.now()): ScoreResult {
  const title = job.title.toLowerCase()
  const body = (job.description ?? '').toLowerCase()
  const reasons: string[] = []

  // Role family
  let role = 0
  const detected = job.roleFamily ?? detectRoleFamily(job.title, job.description)
  if (detected === profile.roleFamily) {
    role = WEIGHTS.role
    reasons.push(`Title reads as ${LABEL[profile.roleFamily]}, which is your target.`)
  } else {
    const titleHits = hits(title, profile.keywords.length ? profile.keywords : ROLE_KEYWORDS[profile.roleFamily])
    if (titleHits.length > 0) {
      role = Math.round(WEIGHTS.role * 0.6)
      reasons.push(`Title is not tagged ${LABEL[profile.roleFamily]}, but names ${titleHits[0]}.`)
    } else if (detected) {
      reasons.push(`Looks like ${LABEL[detected]}, outside the ${LABEL[profile.roleFamily]} target.`)
    } else {
      reasons.push('Could not tell the role from the title.')
    }
  }

  // Keyword overlap
  const keywords = profile.keywords.length ? profile.keywords : ROLE_KEYWORDS[profile.roleFamily]
  const titleHits = hits(title, keywords)
  const bodyHits = hits(body, keywords).filter((k) => !titleHits.includes(k))
  const matched = [...titleHits, ...bodyHits]
  const skills = keywords.length === 0 ? 0 : Math.round((matched.length / keywords.length) * WEIGHTS.skills)
  if (matched.length > 0) {
    reasons.push(
      `${matched.length} of ${keywords.length} keywords appear: ${matched.slice(0, 5).join(', ')}${matched.length > 5 ? '…' : ''}.`,
    )
  } else {
    reasons.push('None of your keywords appear in the text.')
  }

  // Location
  const loc = normalizeLocation(job.location)
  let location = 0
  if (matchesTarget(loc, profile.locations) || (job.workMode === 'REMOTE' && matchesTarget('Remote', profile.locations))) {
    location = WEIGHTS.location
    reasons.push(`Location "${job.location}" is one of your targets.`)
  } else if (loc.target) {
    reasons.push(`Location "${job.location}" maps to ${loc.target}, which you did not ask for.`)
  } else {
    reasons.push(`Location "${job.location}" is outside your targets.`)
  }

  // Recency
  const recency = recencyPoints(job.postedAt, now)
  reasons.push(recency.detail)

  const breakdown: ScoreBreakdown = { role, skills, location, recency: recency.points, similarity: null }
  const score = Math.max(0, Math.min(100, role + skills + location + recency.points))
  return { score, scorer: 'DETERMINISTIC', breakdown, reasons }
}

/**
 * Blend a deterministic score with description similarity. 30% of the total,
 * exactly as the design called for, and the reasons say so.
 */
export function blendWithSimilarity(base: ScoreResult, similarity: number): ScoreResult {
  const blended = Math.round(base.score * 0.7 + Math.max(0, Math.min(1, similarity)) * 100 * 0.3)
  return {
    score: Math.max(0, Math.min(100, blended)),
    scorer: 'HYBRID',
    breakdown: { ...base.breakdown, similarity },
    reasons: [...base.reasons, `Description reads ${Math.round(similarity * 100)}% like your profile (embeddings).`],
  }
}

export function bestScore<T extends { score: number }>(scores: T[] | undefined): T | undefined {
  if (!scores?.length) return undefined
  return scores.reduce((best, current) => (current.score > best.score ? current : best), scores[0])
}

export const SCORE_BANDS = [
  { min: 75, label: 'Strong', tone: 'go' },
  { min: 55, label: 'Worth a look', tone: 'warm' },
  { min: 35, label: 'Long shot', tone: 'quiet' },
  { min: 0, label: 'Skip', tone: 'muted' },
] as const

export function band(score: number) {
  return SCORE_BANDS.find((b) => score >= b.min) ?? SCORE_BANDS[SCORE_BANDS.length - 1]
}
