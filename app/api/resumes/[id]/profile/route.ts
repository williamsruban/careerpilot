import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { applyResumeToProfile, summarizeVariant } from '@/lib/resume/service'
import { recomputeAll } from '@/lib/scoring-service'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const schema = z.object({
  fullName: z.string().max(120).optional(),
  email: z.string().max(200).optional(),
  phone: z.string().max(40).optional(),
  headline: z.string().max(200).optional(),
  summary: z.string().max(4000).optional(),
  city: z.string().max(120).optional(),
})

/**
 * Copy the parsed resume into the profile with the user's corrections applied.
 * Matching reads the profile, so the jobs are rescored immediately.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const { id } = await params
    const parsed = schema.safeParse(await readJson<unknown>(request))
    if (!parsed.success) {
      return json({ error: parsed.error.issues[0]?.message ?? 'Check the values.' }, { status: 400 })
    }

    const db = await getPrisma()
    const variant = await db.resumeVariant.findFirst({ where: { id, userId: user.id } })
    if (!variant) return json({ error: 'No such resume.' }, { status: 404 })

    const applied = await applyResumeToProfile(db, user.id, id, parsed.data)
    const rescored = await recomputeAll(db, user.id)
    return json({ ok: true, resume: summarizeVariant(variant), applied, rescored })
  })
}
