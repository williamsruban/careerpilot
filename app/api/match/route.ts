import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { requireUser } from '@/lib/tenancy'
import { withUsage } from '@/lib/billing/usage'
import { recomputeAll, recomputeScores } from '@/lib/scoring-service'

export const dynamic = 'force-dynamic'

const schema = z.object({ jobId: z.string().optional() })

export async function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const parsed = schema.safeParse(await readJson(request).catch(() => ({})))
    const db = await getPrisma()

    if (parsed.success && parsed.data.jobId) {
      const owned = await db.jobPosting.findFirst({
        where: { id: parsed.data.jobId, userId: user.id },
        select: { id: true },
      })
      if (!owned) return json({ error: 'No such job.' }, { status: 404 })

      const summary = await withUsage(db, user.id, 'resume_match', () =>
        recomputeScores(db, owned.id, user.id),
      )
      if (!summary) return json({ error: 'No such job.' }, { status: 404 })
      return json(summary)
    }

    const count = await withUsage(db, user.id, 'resume_match', () => recomputeAll(db, user.id))
    return json({ rescored: count })
  })
}
