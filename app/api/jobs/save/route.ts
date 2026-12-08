import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { saveSharedJob } from '@/lib/jobs/sharing'
import { recomputeScores } from '@/lib/scoring-service'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const schema = z.object({ jobId: z.string().trim().min(1).max(60) })

/** Copy a shared/public job into the signed-in user's own list. */
export async function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })
    const parsed = schema.safeParse(await readJson<unknown>(request))
    if (!parsed.success) return json({ error: 'Choose a job to save.' }, { status: 400 })

    const db = await getPrisma()
    const copy = await saveSharedJob(db, user.id, parsed.data.jobId)
    await recomputeScores(db, copy.id, user.id)
    return json({ ok: true, id: copy.id }, { status: 201 })
  })
}
