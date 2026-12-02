import { z } from 'zod'
import { getUsage, withUsage } from '@/lib/billing/usage'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { ROLE_KEYWORDS, type RoleFamily } from '@/lib/normalize'
import { parseResumeText, type ParsedResume } from '@/lib/resume/parse'
import { tailorResume } from '@/lib/resume/tailor'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const schema = z.object({ jobId: z.string().min(1) })

function parsedFrom(json: string, content: string): ParsedResume {
  try {
    return JSON.parse(json) as ParsedResume
  } catch {
    return parseResumeText(content)
  }
}

/** One deterministic tailoring pass, metered monthly per plan. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const { id } = await params
    const parsed = schema.safeParse(await readJson(request))
    if (!parsed.success) return json({ error: 'Missing job.' }, { status: 400 })

    const db = await getPrisma()
    const [variant, job, profile] = await Promise.all([
      db.resumeVariant.findFirst({ where: { id, userId: user.id } }),
      db.jobPosting.findFirst({ where: { id: parsed.data.jobId, userId: user.id } }),
      db.profile.findUnique({ where: { userId: user.id } }),
    ])

    if (!variant) return json({ error: 'No such resume.' }, { status: 404 })
    if (!job) return json({ error: 'No such job.' }, { status: 404 })

    const search = await db.searchProfile.findFirst({
      where: { userId: user.id, roleFamily: job.roleFamily ?? undefined, active: true },
    })
    const keywords = search
      ? (JSON.parse(search.keywordsJson) as string[])
      : ROLE_KEYWORDS[(job.roleFamily ?? 'FULLSTACK') as RoleFamily]

    const tailored = await withUsage(db, user.id, 'resume_tailoring', async () => {
      const result = tailorResume({
        parsed: parsedFrom(variant.parsedJson, variant.contentMd),
        original: variant.contentMd,
        profile: {
          fullName: profile?.fullName ?? '',
          headline: profile?.headline ?? '',
          city: profile?.city ?? '',
          summary: profile?.summary ?? '',
        },
        job: {
          title: job.title,
          company: job.company,
          location: job.location,
          description: job.descriptionMd,
        },
        keywords,
      })

      const row = await db.resumeTailoring.create({
        data: {
          userId: user.id,
          resumeVariantId: variant.id,
          jobId: job.id,
          contentMd: result.contentMd,
          matchedJson: JSON.stringify(result.matched),
          gapsJson: JSON.stringify(result.gaps),
        },
      })

      return { row, result }
    })

    const usage = await getUsage(db, user.id, 'resume_tailoring')

    return json({
      ok: true,
      id: tailored.row.id,
      contentMd: tailored.result.contentMd,
      matched: tailored.result.matched,
      gaps: tailored.result.gaps,
      suggestions: tailored.result.suggestions,
      usage,
    })
  })
}
