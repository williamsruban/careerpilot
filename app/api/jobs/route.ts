import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import {
  canonicalUrl,
  dedupeKeyFor,
  isBlockedForFetch,
  parseJobPostingHtml,
  sourceFromUrl,
} from '@/lib/capture'
import { extensionCors, handle, isAllowedOrigin, json, readJson, withExtensionCors } from '@/lib/http'
import { requireExtensionUser } from '@/lib/tenancy'
import { withUsage } from '@/lib/billing/usage'
import { detectRoleFamily, normalizeLocation } from '@/lib/normalize'
import { recomputeScores } from '@/lib/scoring-service'
import { hostOf } from '@/lib/capture'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  url: z.string().url(),
  title: z.string().trim().max(300).optional(),
  company: z.string().trim().max(200).optional(),
  location: z.string().trim().max(300).optional(),
  description: z.string().max(50_000).optional(),
  postedAt: z.string().datetime().optional(),
  source: z.string().trim().max(100).optional(),
})

const PRIVATE = /^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|169\.254\.|\[::1\]|::1)/

function isPrivateHost(host: string): boolean {
  if (PRIVATE.test(host)) return true
  const [first, second] = host.split('.').map(Number)
  return first === 172 && second >= 16 && second <= 31
}

async function fetchPage(url: string): Promise<string | null> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8000)
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        // Identify honestly. Sites that do not want automated reads can refuse.
        'user-agent': 'CareerPilotBot/1.0 (+personal job tracker; contact: owner)',
        accept: 'text/html,application/xhtml+xml',
      },
    })
    clearTimeout(timer)
    if (!response.ok) return null

    const type = response.headers.get('content-type') ?? ''
    if (!type.includes('html')) return null

    const text = await response.text()
    return text.slice(0, 400_000)
  } catch {
    return null
  }
}

export async function POST(request: Request) {
  return withExtensionCors(request, () => captureJob(request))
}

async function captureJob(request: Request) {
  return handle(async () => {
    const user = await requireExtensionUser(request)
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const parsed = bodySchema.safeParse(await readJson(request))
    if (!parsed.success) {
      return json({ error: 'Paste a full job URL first.' }, { status: 400 })
    }

    const input = parsed.data
    const url = new URL(input.url)
    if (!['http:', 'https:'].includes(url.protocol)) {
      return json({ error: 'Only http and https links are accepted.' }, { status: 400 })
    }

    const host = hostOf(input.url) ?? ''
    if (isPrivateHost(host)) {
      return json({ error: 'That host is not reachable from here.' }, { status: 400 })
    }

    const db = await getPrisma()
    const key = dedupeKeyFor({ url: input.url, title: input.title, company: input.company })
    const existing = await db.jobPosting.findUnique({
      where: { userId_dedupeKey: { userId: user.id, dedupeKey: key } },
    })

    if (existing) {
      // Already captured and scored once. Do not spend a match on a duplicate;
      // the Rescore button is the explicit path.
      return json({ id: existing.id, duplicate: true })
    }

    let captured: {
      title: string
      company: string
      location: string
      descriptionMd: string
      postedAt: Date | null
    } | null = null

    const supplied = Boolean(input.title || input.description)

    if (supplied) {
      // Extension path: the user is looking at the page; we never re-fetch it.
      captured = {
        title: input.title?.trim() || 'Untitled role',
        company: input.company?.trim() || host.replace(/^www\./, ''),
        location: input.location?.trim() || '',
        descriptionMd: input.description?.trim() || '',
        postedAt: input.postedAt ? new Date(input.postedAt) : null,
      }
    } else if (isBlockedForFetch(input.url)) {
      return json(
        {
          error:
            'LinkedIn blocks automated reads, so the server will not fetch that page. ' +
            'Use the extension’s “Save this job” button, or paste the title and description yourself.',
          needsManual: true,
        },
        { status: 422 },
      )
    } else {
      const html = await fetchPage(input.url)
      if (!html) {
        return json(
          {
            error: 'Could not read that page. Paste the title and description instead.',
            needsManual: true,
          },
          { status: 422 },
        )
      }
      const parsedJob = parseJobPostingHtml(html, input.url)
      if (!parsedJob) {
        return json(
          { error: 'No job details found on that page. Paste them manually.', needsManual: true },
          { status: 422 },
        )
      }
      captured = parsedJob
    }

    const location = normalizeLocation(captured.location || '')
    const roleFamily = detectRoleFamily(captured.title, captured.descriptionMd)

    const job = await withUsage(db, user.id, 'jobs', async () => {
      const created = await db.jobPosting.create({
        data: {
          userId: user.id,
          source: input.source ?? sourceFromUrl(input.url),
          externalUrl: canonicalUrl(input.url),
          dedupeKey: key,
          title: captured.title,
          company: captured.company,
          location: captured.location,
          workMode: location.workMode,
          roleFamily,
          descriptionMd: captured.descriptionMd,
          postedAt: captured.postedAt,
        },
      })

      await recomputeScores(db, created.id, user.id)
      await db.eventLog.create({
        data: {
          userId: user.id,
          kind: 'job.captured',
          detailJson: JSON.stringify({ jobId: created.id, source: created.source }),
        },
      })

      return created
    })

    return json({ id: job.id, duplicate: false }, { status: 201 })
  })
}

export async function OPTIONS(request: Request) {
  return new Response(null, {
    status: 204,
    headers: extensionCors(request),
  })
}
