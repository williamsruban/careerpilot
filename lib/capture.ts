import { createHash } from 'node:crypto'

/**
 * Hosts we never fetch on the user's behalf. LinkedIn is here for two
 * reasons: its user agreement prohibits automated access, and unauthenticated
 * requests are answered with a login wall anyway. The extension sends what the
 * user can already see; the server does not go and get it.
 */
export const NEVER_FETCH = ['linkedin.com', 'www.linkedin.com', 'linkedin.cn'] as const

export function hostOf(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).hostname.toLowerCase()
  } catch {
    return null
  }
}

export function isBlockedForFetch(rawUrl: string): boolean {
  const host = hostOf(rawUrl)
  if (!host) return true
  return NEVER_FETCH.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))
}

const TRACKING_PARAMS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'trk',
  'trackingid',
  'refid',
  'src',
  'ref',
  'gh_src',
  'lever-source',
  'source',
]

/** Stable identity for a posting. Drops tracking noise, keeps the job id. */
export function canonicalUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl)
    url.hash = ''

    // LinkedIn's search pages keep the open posting in currentJobId. That id
    // is the job's real identity, so both URL shapes dedupe together.
    const currentJobId = url.searchParams.get('currentJobId')
    if (currentJobId && /^\d+$/.test(currentJobId) && url.pathname.startsWith('/jobs/search')) {
      url.pathname = `/jobs/view/${currentJobId}`
      url.search = ''
    }

    for (const param of TRACKING_PARAMS) url.searchParams.delete(param)
    // LinkedIn job URLs: keep /jobs/view/<id> and drop trailing slugs.
    const match = url.pathname.match(/^\/jobs\/view\/(\d+)/)
    if (match) url.pathname = `/jobs/view/${match[1]}`
    url.pathname = url.pathname.replace(/\/+$/, '')
    url.hostname = url.hostname.toLowerCase()
    return url.toString()
  } catch {
    return rawUrl.trim().toLowerCase()
  }
}

export function dedupeKeyFor(input: { url: string; title?: string; company?: string }): string {
  const base = canonicalUrl(input.url)
  const seed = base || `${input.title ?? ''}|${input.company ?? ''}`.toLowerCase()
  return createHash('sha256').update(seed).digest('hex').slice(0, 32)
}

export function sourceFromUrl(rawUrl: string): string {
  const host = hostOf(rawUrl) ?? ''
  if (host.includes('linkedin.')) return 'linkedin'
  if (host.includes('greenhouse.io')) return 'greenhouse'
  if (host.includes('lever.co')) return 'lever'
  if (host.includes('ashbyhq.com')) return 'ashby'
  if (host.includes('smartrecruiters.com')) return 'smartrecruiters'
  if (host.includes('myworkdayjobs.com') || host.includes('workday.com')) return 'workday'
  if (host.includes('naukri.com')) return 'naukri'
  if (host.includes('indeed.')) return 'indeed'
  return host.replace(/^www\./, '') || 'manual'
}

export interface CapturedJob {
  title: string
  company: string
  location: string
  descriptionMd: string
  postedAt: Date | null
  salaryNote?: string
  remote: boolean
}

interface JsonLdNode {
  '@type'?: string | string[]
  [key: string]: unknown
}

function flatten(node: unknown, out: JsonLdNode[] = []): JsonLdNode[] {
  if (Array.isArray(node)) {
    for (const item of node) flatten(item, out)
  } else if (node && typeof node === 'object') {
    const obj = node as JsonLdNode
    out.push(obj)
    if (obj['@graph']) flatten(obj['@graph'], out)
  }
  return out
}

function toStringValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  if (value && typeof value === 'object') {
    const obj = value as { name?: unknown; value?: unknown }
    if (typeof obj.name === 'string') return obj.name
    if (typeof obj.value === 'string' || typeof obj.value === 'number') return String(obj.value)
  }
  return ''
}

/** Text from HTML, with block boundaries preserved as blank lines. */
export function stripHtml(html: string): string {
  const withoutNoise = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')

  const withBreaks = withoutNoise
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')

  return withBreaks
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/&quot;|&ldquo;|&rdquo;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function locationFrom(node: JsonLdNode): { location: string; remote: boolean } {
  const remote =
    toStringValue(node.jobLocationType).toUpperCase() === 'TELECOMMUTE' ||
    Boolean(node.applicantLocationRequirements)

  const place = node.jobLocation
  const first = Array.isArray(place) ? place[0] : place
  if (first && typeof first === 'object') {
    const address = (first as { address?: Record<string, unknown> }).address
    if (address) {
      const city = toStringValue(address.addressLocality)
      const region = toStringValue(address.addressRegion)
      const country = toStringValue(address.addressCountry)
      const parts = [city, region, country].filter(Boolean)
      if (parts.length) return { location: parts.join(', '), remote }
    }
  }

  return { location: remote ? 'Remote' : '', remote }
}

/**
 * Reads schema.org JobPosting from a page the user pasted. Structured data is
 * published for exactly this purpose, which is why it is the one thing we read
 * instead of screen-scraping.
 */
export function parseJobPostingHtml(html: string, url: string): CapturedJob | null {
  const scripts = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]

  for (const match of scripts) {
    let parsed: unknown
    try {
      parsed = JSON.parse(match[1].trim())
    } catch {
      continue
    }

    const jobPosting = flatten(parsed).find((node) => {
      const type = node['@type']
      return type === 'JobPosting' || (Array.isArray(type) && type.includes('JobPosting'))
    })

    if (!jobPosting) continue

    const organization = jobPosting.hiringOrganization as { name?: unknown } | undefined
    const { location, remote } = locationFrom(jobPosting)
    const descriptionHtml = toStringValue(jobPosting.description)
    const salary = jobPosting.baseSalary
      ? toStringValue(jobPosting.baseSalary) ||
        `${toStringValue((jobPosting.baseSalary as Record<string, unknown>)?.value)}`
      : undefined

    return {
      title: toStringValue(jobPosting.title).trim(),
      company: toStringValue(organization?.name).trim() || hostOf(url)?.replace(/^www\./, '') || 'Unknown',
      location: location || (remote ? 'Remote' : ''),
      descriptionMd: stripHtml(descriptionHtml),
      postedAt: toStringValue(jobPosting.datePosted) ? new Date(toStringValue(jobPosting.datePosted)) : null,
      salaryNote: salary || undefined,
      remote,
    }
  }

  // Fall back to the page's own title rather than inventing anything.
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  if (!titleTag) return null

  const title = stripHtml(titleTag[1])
    .replace(/\s*[|\-–]\s*(LinkedIn|Indeed|Naukri|Glassdoor).*$/i, '')
    .trim()

  return {
    title: title || 'Untitled role',
    company: hostOf(url)?.replace(/^www\./, '') ?? 'Unknown',
    location: '',
    descriptionMd: '',
    postedAt: null,
    remote: false,
  }
}
