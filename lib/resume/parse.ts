import { ROLE_KEYWORDS, type RoleFamily } from '@/lib/normalize'

/**
 * Deterministic resume parsing.
 *
 * No model and no network: headings, contact details and skills are read with
 * plain rules. The result is shown to the user before anything is tailored, so
 * a bad parse is visible rather than silently trusted.
 */

export const RESUME_MAX_CHARS = 200_000

export interface ParsedSection {
  /** Stable key: summary, skills, experience, projects, education, ... */
  key: string
  heading: string
  body: string
}

export interface ParsedResume {
  name: string
  email: string
  phone: string
  links: string[]
  headline: string
  summary: string
  skills: string[]
  sections: ParsedSection[]
  yearsExperience: number | null
  wordCount: number
  warnings: string[]
}

const SECTION_ALIASES: Record<string, string[]> = {
  summary: ['summary', 'profile', 'professional summary', 'career summary', 'objective', 'about', 'about me'],
  skills: [
    'skills',
    'technical skills',
    'core skills',
    'key skills',
    'core competencies',
    'technologies',
    'tech stack',
    'toolkit',
  ],
  experience: [
    'experience',
    'work experience',
    'professional experience',
    'employment',
    'employment history',
    'work history',
    'career history',
  ],
  projects: ['projects', 'selected projects', 'personal projects', 'side projects'],
  education: ['education', 'academic background', 'qualifications', 'academics'],
  certifications: ['certifications', 'certificates', 'licenses', 'courses', 'training'],
  achievements: ['achievements', 'awards', 'honours', 'honors', 'accomplishments'],
}

const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/
const URL_RE = /(?:https?:\/\/|www\.|linkedin\.com\/|github\.com\/)[^\s<>()]+/gi
const BULLET_RE = /^\s*(?:[-*•·–—]|\d+[.)])\s*/

function cleanLine(line: string): string {
  return line.replace(/\s+/g, ' ').trim()
}

function trimUrl(url: string): string {
  const cleaned = url.replace(/[.,;:!?)]+$/, '')
  if (/^https?:\/\//i.test(cleaned)) return cleaned
  return `https://${cleaned.replace(/^\/+/, '')}`
}

export function normalizeResumeText(input: string): string {
  return input
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[ \u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function sectionKeyFor(line: string): string | null {
  const heading = cleanLine(line)
    .replace(/^#+\s*/, '')
    .replace(/[:：]\s*$/, '')
    .toLowerCase()
  if (!heading || heading.length > 40) return null

  for (const [key, aliases] of Object.entries(SECTION_ALIASES)) {
    if (aliases.includes(heading)) return key
  }
  return null
}

function looksLikeContact(line: string): boolean {
  return EMAIL_RE.test(line) || /https?:\/\//i.test(line) || /(?:linkedin|github)\.com/i.test(line)
}

function findName(lines: string[]): { name: string; index: number } {
  for (let index = 0; index < Math.min(lines.length, 12); index += 1) {
    const line = cleanLine(lines[index] ?? '')
    if (!line || looksLikeContact(line) || sectionKeyFor(line)) continue
    if (/^(resume|curriculum vitae|cv)$/i.test(line)) continue
    if (/\d{3,}/.test(line)) continue
    if (line.length < 2 || line.length > 60) continue
    const words = line.split(' ').filter(Boolean)
    if (words.length > 5) continue
    if (!/[A-Za-z\u00c0-\u024f]/.test(line)) continue
    return { name: line, index }
  }
  return { name: '', index: -1 }
}

function findPhone(lines: string[]): string {
  for (const raw of lines.slice(0, 20)) {
    const line = cleanLine(raw)
    if (!line || looksLikeContact(line) || line.includes('@')) continue
    if (!/[+\d][\d\s().-]{7,}/.test(line)) continue
    const digits = line.replace(/\D/g, '')
    if (digits.length >= 10 && digits.length <= 13 && line.length <= 40) return line
  }
  return ''
}

function splitSkills(body: string): string[] {
  const found: string[] = []
  for (const raw of body.split('\n')) {
    const line = raw.replace(BULLET_RE, '').trim()
    if (!line) continue
    // "Languages: Java, Kotlin" keeps the values, not the label.
    const withoutLabel = line.includes(':') ? line.slice(line.indexOf(':') + 1) : line
    for (const piece of withoutLabel.split(/[,;|•·/]+/)) {
      const skill = piece.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim()
      if (skill.length < 1 || skill.length > 40) continue
      if (skill.split(' ').length > 5) continue
      if (/[.!?]$/.test(skill)) continue
      if (!/[A-Za-z]/.test(skill)) continue
      found.push(skill)
    }
  }
  return found
}

function dedupe(items: string[]): string[] {
  const seen = new Set<string>()
  const output: string[] = []
  for (const item of items) {
    const key = item.trim().toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    output.push(item.trim())
  }
  return output
}

function detectYears(text: string): number | null {
  const match = text.match(/(\d{1,2})\s*\+?\s*(?:years?|yrs?)/i)
  if (!match) return null
  const value = Number(match[1])
  return Number.isFinite(value) && value >= 0 && value <= 50 ? value : null
}

export function parseResumeText(raw: string): ParsedResume {
  const text = normalizeResumeText(raw)
  const lines = text.split('\n')

  const email = text.match(EMAIL_RE)?.[0] ?? ''
  const links = dedupe(Array.from(text.matchAll(URL_RE), (match) => trimUrl(match[0]))).slice(0, 6)
  const phone = findPhone(lines)
  const { name, index: nameIndex } = findName(lines)

  const sections: ParsedSection[] = []
  let current: ParsedSection | null = null
  const preamble: string[] = []

  for (const rawLine of lines) {
    const line = rawLine.trimEnd()
    const key = sectionKeyFor(line)

    if (key) {
      if (current) sections.push({ ...current, body: current.body.trim() })
      current = { key, heading: cleanLine(line).replace(/^#+\s*/, '').replace(/[:：]\s*$/, ''), body: '' }
      continue
    }

    // Inline "Skills: React, Node" is a section on one line.
    const inline = line.match(/^([A-Za-z ]{3,30}):\s*(.+)$/)
    if (inline && sectionKeyFor(inline[1])) {
      const inlineKey = sectionKeyFor(inline[1])
      if (current) sections.push({ ...current, body: current.body.trim() })
      current = null
      sections.push({ key: inlineKey!, heading: cleanLine(inline[1]), body: inline[2] })
      continue
    }

    if (current) current.body += `${line}\n`
    else if (line.trim()) preamble.push(line.trim())
  }
  if (current) sections.push({ ...current, body: current.body.trim() })

  const summarySection = sections.find((section) => section.key === 'summary')
  const firstParagraph = preamble
    .filter((line) => line !== name && !looksLikeContact(line))
    .join(' ')
    .split(/(?<=\.)\s+/)[0]

  const summary = (summarySection?.body ?? firstParagraph ?? '').replace(/\s+/g, ' ').trim().slice(0, 1200)

  const declaredSkills = sections
    .filter((section) => section.key === 'skills')
    .flatMap((section) => splitSkills(section.body))

  // Also pick up the role vocabulary the matcher understands, so a resume that
  // lists "Next.js" in an experience bullet still contributes a skill.
  const lower = text.toLowerCase()
  const known: string[] = []
  for (const family of Object.keys(ROLE_KEYWORDS) as RoleFamily[]) {
    for (const keyword of ROLE_KEYWORDS[family]) {
      if (lower.includes(keyword.toLowerCase())) known.push(keyword)
    }
  }

  const skills = dedupe([...declaredSkills, ...known]).slice(0, 60)

  const headlineLine = preamble.find(
    (line) =>
      line !== name &&
      !looksLikeContact(line) &&
      line.length >= 5 &&
      line.length <= 100 &&
      !BULLET_RE.test(line),
  )
  const headline = sections.length ? '' : (headlineLine ?? '').slice(0, 120)

  const words = text.split(/\s+/).filter(Boolean)
  const warnings: string[] = []
  if (!email) warnings.push('No email address was found in the header.')
  if (!phone) warnings.push('No phone number was found in the header.')
  if (!summary) warnings.push('No summary or opening paragraph was found.')
  if (!skills.length) warnings.push('No skills were found. Add a skills section or mention tools in your bullets.')
  if (!sections.some((section) => section.key === 'experience')) {
    warnings.push('No experience section heading was found.')
  }
  if (words.length < 120) warnings.push('This resume is short. Add detail before tailoring it for a role.')

  return {
    name,
    email,
    phone,
    links,
    headline,
    summary,
    skills,
    sections,
    yearsExperience: detectYears(text),
    wordCount: words.length,
    warnings: warnings.slice(0, 6),
  }
}
