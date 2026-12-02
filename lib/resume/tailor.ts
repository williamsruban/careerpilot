import type { ParsedResume } from './parse'

/**
 * Template tailoring.
 *
 * The resume is rebuilt from the parsed sections using a fixed template. Nothing
 * is invented: experience, projects and education are copied from the original,
 * while the summary and skill order are adjusted to the job's vocabulary.
 */

export interface TailorProfile {
  fullName: string
  headline: string
  city: string
  summary: string
}

export interface TailorJob {
  title: string
  company: string
  location: string
  description: string
}

export interface TailorResult {
  contentMd: string
  matched: string[]
  gaps: string[]
  suggestions: string[]
}

function lower(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim()
}

function dedupe(items: string[]): string[] {
  const seen = new Set<string>()
  const output: string[] = []
  for (const item of items) {
    const key = lower(item)
    if (!key || seen.has(key)) continue
    seen.add(key)
    output.push(item.trim())
  }
  return output
}

function withStop(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

function contactLine(parsed: ParsedResume, profile: TailorProfile): string {
  const parts = dedupe([
    parsed.email,
    parsed.phone,
    profile.city,
    ...parsed.links.slice(0, 4),
  ]).filter(Boolean)
  return parts.join(' · ')
}

function skillsFor(parsed: ParsedResume, matched: string[]): { strong: string[]; rest: string[] } {
  const strong: string[] = []
  const used = new Set<string>()

  for (const keyword of matched) {
    const key = lower(keyword)
    for (const skill of parsed.skills) {
      const skillKey = lower(skill)
      if (used.has(skillKey)) continue
      if (skillKey === key || skillKey.includes(key) || key.includes(skillKey)) {
        strong.push(skill)
        used.add(skillKey)
        break
      }
    }
  }

  const rest = parsed.skills.filter((skill) => !used.has(lower(skill)))
  return { strong, rest }
}

function sectionByKey(parsed: ParsedResume, key: string): string {
  return parsed.sections
    .filter((section) => section.key === key)
    .map((section) => section.body.trim())
    .filter(Boolean)
    .join('\n\n')
}

export function tailorResume(input: {
  parsed: ParsedResume
  original: string
  profile: TailorProfile
  job: TailorJob
  keywords: string[]
}): TailorResult {
  const { parsed, original, profile, job, keywords } = input
  const resumeText = lower(
    `${parsed.summary}\n${parsed.skills.join(' ')}\n${parsed.sections.map((section) => section.body).join('\n')}`,
  )
  const jobText = lower(`${job.title} ${job.company} ${job.description}`)

  const uniqueKeywords = dedupe(keywords.filter((keyword) => keyword.trim().length > 1))
  const matched = uniqueKeywords.filter((keyword) => resumeText.includes(lower(keyword)))
  const gaps = uniqueKeywords.filter(
    (keyword) => jobText.includes(lower(keyword)) && !resumeText.includes(lower(keyword)),
  )

  const name = parsed.name || profile.fullName || 'Your name'
  const contact = contactLine(parsed, profile)
  const header = contact ? `# ${name}\n\n${contact}` : `# ${name}`

  const baseSummary = (profile.summary || parsed.summary).trim()
  const strength = matched.slice(0, 3)
  const target = `Targeting ${job.title} at ${job.company}${
    job.location ? ` in ${job.location}` : ''
  }${strength.length ? `; strongest overlap in ${strength.join(', ')}` : ''}.`
  const summaryBody = baseSummary ? `${withStop(baseSummary)}\n\n${target}` : target

  const { strong, rest } = skillsFor(parsed, matched)
  const skillLines: string[] = []
  if (strong.length) skillLines.push(`- **${strong.join(' · ')}**`)
  if (rest.length) skillLines.push(`- ${rest.join(' · ')}`)

  const experience = sectionByKey(parsed, 'experience')
  const projects = sectionByKey(parsed, 'projects')
  const education = sectionByKey(parsed, 'education')
  const certifications = sectionByKey(parsed, 'certifications')
  const achievements = sectionByKey(parsed, 'achievements')

  const blocks: string[] = [header, `## Summary\n\n${summaryBody}`]
  if (skillLines.length) blocks.push(`## Skills\n\n${skillLines.join('\n')}`)
  if (experience) blocks.push(`## Experience\n\n${experience}`)
  if (projects) blocks.push(`## Projects\n\n${projects}`)
  if (education) blocks.push(`## Education\n\n${education}`)
  if (certifications) blocks.push(`## Certifications\n\n${certifications}`)
  if (achievements) blocks.push(`## Achievements\n\n${achievements}`)

  // A resume with no recognisable headings still gets the targeted summary, but
  // the body is left exactly as the user wrote it.
  const contentMd = parsed.sections.length
    ? blocks.join('\n\n')
    : [`## Summary\n\n${summaryBody}`, original.trim()].join('\n\n')

  const suggestions: string[] = []
  for (const gap of gaps.slice(0, 4)) {
    suggestions.push(`Add ${gap} if you have used it; the posting mentions it and the resume does not.`)
  }
  if (parsed.warnings.some((warning) => warning.startsWith('No email'))) {
    suggestions.push('Put an email address in the header so the recruiter can reply.')
  }
  if (parsed.warnings.some((warning) => warning.startsWith('No phone'))) {
    suggestions.push('Add a phone number in the format you are happy to share.')
  }
  if (!parsed.skills.length) {
    suggestions.push('Add a skills section using the tools named in the posting.')
  }
  if (matched.length < 3) {
    suggestions.push('Name two or three concrete tools from the posting in your summary or first bullet.')
  }
  suggestions.push('Keep every bullet tied to something the original resume can support.')

  return {
    contentMd: contentMd.trim(),
    matched: matched.slice(0, 20),
    gaps: gaps.slice(0, 12),
    suggestions: suggestions.slice(0, 6),
  }
}
