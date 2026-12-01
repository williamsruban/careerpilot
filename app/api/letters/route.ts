import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { requireUser } from '@/lib/tenancy'
import { bestScore } from '@/lib/match'
import { ROLE_KEYWORDS, type RoleFamily } from '@/lib/normalize'
import { draftLetter, type LetterAnswers } from '@/lib/letters'

export const dynamic = 'force-dynamic'

const schema = z.object({ jobId: z.string().min(1) })

/** Deterministic letter: assembled only from stored facts, never invented. */
export async function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const parsed = schema.safeParse(await readJson(request))
    if (!parsed.success) return json({ error: 'Missing job.' }, { status: 400 })

    const db = await getPrisma()
    const [job, profile] = await Promise.all([
      db.jobPosting.findFirst({ where: { id: parsed.data.jobId, userId: user.id }, include: { scores: true } }),
      db.profile.findUnique({ where: { userId: user.id } }),
    ])

    if (!job) return json({ error: 'No such job.' }, { status: 404 })
    if (!profile) return json({ error: 'Set your profile first.' }, { status: 400 })

    const search = await db.searchProfile.findFirst({
      where: { userId: user.id, roleFamily: job.roleFamily ?? undefined, active: true },
    })
    const keywords = search
      ? (JSON.parse(search.keywordsJson) as string[])
      : ROLE_KEYWORDS[(job.roleFamily ?? 'FULLSTACK') as RoleFamily]

    const text = `${job.title} ${job.descriptionMd}`.toLowerCase()
    const matched = keywords.filter((k) => text.includes(k.toLowerCase()))
    const strongest = bestScore(job.scores)

    const letter = draftLetter({
      profile: {
        fullName: profile.fullName,
        headline: profile.headline,
        city: profile.city,
        summary: profile.summary,
      },
      job: {
        title: job.title,
        company: job.company,
        roleFamily: (job.roleFamily ?? null) as RoleFamily | null,
        description: job.descriptionMd,
      },
      matchedKeywords: matched.length ? matched : keywords.slice(0, 3),
      answers: JSON.parse(profile.answersJson || '{}') as LetterAnswers,
    })

    return json({ letter, matchedKeywords: matched, score: strongest?.score ?? null })
  })
}
