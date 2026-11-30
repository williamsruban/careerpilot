export type RoleFamily = 'FULLSTACK' | 'JAVA' | 'LARAVEL'
export type WorkMode = 'ONSITE' | 'HYBRID' | 'REMOTE'

/**
 * The three families this cockpit is built around. Keywords are matched as
 * whole-ish tokens against lowercased text, so "java" does not match
 * "javascript" — that distinction is the whole point of keeping families apart.
 */
export const ROLE_KEYWORDS: Record<RoleFamily, string[]> = {
  FULLSTACK: [
    'full stack',
    'fullstack',
    'full-stack',
    'mern',
    'mean stack',
    'react',
    'react.js',
    'next.js',
    'node',
    'node.js',
    'nodejs',
    'typescript',
    'express',
    'nestjs',
    'rest api',
    'graphql',
    'postgresql',
  ],
  JAVA: [
    'java',
    'spring boot',
    'spring',
    'hibernate',
    'jpa',
    'maven',
    'gradle',
    'microservices',
    'jvm',
    'junit',
    'jakarta',
    'quarkus',
  ],
  LARAVEL: [
    'laravel',
    'php',
    'eloquent',
    'blade',
    'artisan',
    'composer',
    'symfony',
    'livewire',
    'laravel livewire',
    'mysql',
  ],
}

export const DEFAULT_LOCATIONS = ['Chennai', 'Bangalore', 'Remote'] as const

/** Accepted spellings of a target city, lowercased. */
export const LOCATION_ALIASES: Record<string, string[]> = {
  chennai: ['chennai', 'madras', 'chennai city', 'madras city', 'chengalpattu', 'sriperumbudur'],
  bangalore: ['bangalore', 'bengaluru', 'bengaluru urban', 'blr', 'bangalore rural', 'bengaluru rural'],
  remote: [
    'remote',
    'remote - india',
    'remote india',
    'work from home',
    'wfh',
    'anywhere',
    'distributed',
    'remote-first',
    'remote first',
    'fully remote',
  ],
}

export interface NormalizedLocation {
  /** Canonical target key, or null when the string is not one of yours. */
  target: 'chennai' | 'bangalore' | 'remote' | null
  workMode: WorkMode
  raw: string
}

function has(text: string, needles: string[]): string | null {
  for (const needle of needles) {
    if (text.includes(needle)) return needle
  }
  return null
}

export function normalizeLocation(raw: string): NormalizedLocation {
  const text = raw.toLowerCase().replace(/\s+/g, ' ').trim()

  const target =
    (has(text, LOCATION_ALIASES.chennai) && 'chennai') ||
    (has(text, LOCATION_ALIASES.bangalore) && 'bangalore') ||
    (has(text, LOCATION_ALIASES.remote) && 'remote') ||
    null

  let workMode: WorkMode = 'ONSITE'
  if (target === 'remote' || has(text, ['remote', 'work from home', 'wfh'])) workMode = 'REMOTE'
  else if (has(text, ['hybrid'])) workMode = 'HYBRID'

  return { target: target || null, workMode, raw }
}

/**
 * Token-aware family detection. A title hit outweighs any reasonable pile of
 * body hits, so a "Java Developer" ad that mentions React in the benefits does
 * not flip family. Four points per title hit against one per body hit.
 */
export function detectRoleFamily(title: string, description = ''): RoleFamily | null {
  const t = title.toLowerCase()
  const d = description.toLowerCase()

  let best: { family: RoleFamily; score: number } | null = null

  for (const family of Object.keys(ROLE_KEYWORDS) as RoleFamily[]) {
    let score = 0
    for (const keyword of ROLE_KEYWORDS[family]) {
      if (t.includes(keyword)) score += 4
      else if (d.includes(keyword)) score += 1
    }
    // "javascript" contains "java": remove the false positive explicitly.
    if (family === 'JAVA') score -= (d.match(/javascript/g) ?? []).length
    if (!best || score > best.score) best = { family, score }
  }

  return best && best.score >= 3 ? best.family : null
}

export function matchesTarget(input: NormalizedLocation | string, targets: string[]): boolean {
  const loc = typeof input === 'string' ? normalizeLocation(input) : input
  if (!loc.target) return false
  return targets.some((target) => {
    const t = target.toLowerCase()
    if (loc.target === 'remote' && (t.includes('remote') || t.includes('anywhere'))) return true
    return LOCATION_ALIASES[loc.target!]?.includes(t) || t === loc.target
  })
}

/** Lowercased, whitespace-collapsed text used by every scorer and matcher. */
export function normalizeText(input: string): string {
  return input.toLowerCase().replace(/\s+/g, ' ').trim()
}
