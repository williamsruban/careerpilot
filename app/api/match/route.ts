import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson, requireSession } from '@/lib/http'
import { recomputeAll, recomputeScores } from '@/lib/scoring-service'

export const dynamic = 'force-dynamic'

const schema = z.object({ jobId: z.string().optional() })

export async function POST(request: Request) {
  return handle(async () => {
    await requireSession()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const parsed = schema.safeParse(await readJson(request).catch(() => ({})))
    const db = await getPrisma()

    if (parsed.success && parsed.data.jobId) {
      const summary = await recomputeScores(db, parsed.data.jobId)
      if (!summary) return json({ error: 'No such job.' }, { status: 404 })
      return json(summary)
    }

    const count = await recomputeAll(db)
    return json({ rescored: count })
  })
}
