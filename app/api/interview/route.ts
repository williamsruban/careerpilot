import { z } from 'zod'
import { getUsage, withUsage } from '@/lib/billing/usage'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { buildInterviewPack } from '@/lib/interview/bank'
import { ROLE_KEYWORDS, type RoleFamily } from '@/lib/normalize'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const FAMILIES = ['FULLSTACK', 'JAVA', 'LARAVEL'] as const

const schema = z
  .object({
    jobId: z.string().min(1).optional(),
    roleFamily: z.enum(FAMILIES).optional(),
  })
  .refine((value) => value.jobId !== undefined || value.roleFamily !== undefined, {
    message: 'Choose a job or a role family.',
  })

function keywordList(roleFamily: RoleFamily): string[] {
  return ROLE_KEYWORDS[roleFamily]
}

export async function GET() {
  return handle(async () => {
    const user = await requireUser()
    const db = await getPrisma()

    const packs = await db.interviewPack.findMany({
      where: { userId: user.id },
      include: { job: { select: { title: true, company: true } } },
      orderBy: { createdAt: 'desc' },
      take: 20,
    })

    return json({
      packs: packs.map((pack) => ({
        id: pack.id,
        roleFamily: pack.roleFamily,
        jobTitle: pack.job?.title ?? null,
        company: pack.job?.company ?? null,
        createdAt: pack.createdAt.toISOString(),
        questions: JSON.parse(pack.questionsJson || '[]') as unknown[],
      })),
    })
  })
}

/** Build and store an interview pack, metered monthly per plan. */
export async function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const parsed = schema.safeParse(await readJson(request))
    if (!parsed.success) {
      return json({ error: parsed.error.issues[0]?.message ?? 'Choose a job.' }, { status: 400 })
    }

    const db = await getPrisma()
    const job = parsed.data.jobId
      ? await db.jobPosting.findFirst({ where: { id: parsed.data.jobId, userId: user.id } })
      : null

    if (parsed.data.jobId && !job) return json({ error: 'No such job.' }, { status: 404 })

    const roleFamily = (job?.roleFamily ?? parsed.data.roleFamily ?? 'FULLSTACK') as RoleFamily

    const [profile, search] = await Promise.all([
      db.profile.findUnique({ where: { userId: user.id } }),
      db.searchProfile.findFirst({ where: { userId: user.id, roleFamily, active: true } }),
    ])

    const jobText = `${job?.title ?? ''} ${job?.descriptionMd ?? ''}`.toLowerCase()
    const candidates = search
      ? (JSON.parse(search.keywordsJson) as string[])
      : keywordList(roleFamily)
    const matchedKeywords = candidates.filter((keyword) => jobText.includes(keyword.toLowerCase()))
    const focus = (matchedKeywords.length ? matchedKeywords : candidates).slice(0, 6)

    const result = await withUsage(db, user.id, 'interview_prep', async () => {
      const pack = buildInterviewPack({
        roleFamily,
        jobTitle: job?.title,
        company: job?.company,
        description: job?.descriptionMd,
        matchedKeywords: focus,
        answers: JSON.parse(profile?.answersJson || '{}') as Record<string, string>,
        city: profile?.city,
      })

      const row = await db.interviewPack.create({
        data: {
          userId: user.id,
          jobId: job?.id ?? null,
          roleFamily,
          questionsJson: JSON.stringify(pack.questions),
        },
      })

      return { row, pack }
    })

    const usage = await getUsage(db, user.id, 'interview_prep')

    return json({
      ok: true,
      id: result.row.id,
      questions: result.pack.questions,
      focusKeywords: result.pack.focusKeywords,
      usage,
    })
  })
}
