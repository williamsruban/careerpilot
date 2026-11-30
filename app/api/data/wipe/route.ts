import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson, requireSession } from '@/lib/http'

export const dynamic = 'force-dynamic'

const schema = z.object({ confirm: z.literal('DELETE') })

/** Deletes everything, in FK order. Deliberately awkward to call by accident. */
export async function POST(request: Request) {
  return handle(async () => {
    await requireSession()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const parsed = schema.safeParse(await readJson(request))
    if (!parsed.success) return json({ error: 'Type DELETE to confirm.' }, { status: 400 })

    const db = await getPrisma()
    await db.$transaction([
      db.matchScore.deleteMany(),
      db.application.deleteMany(),
      db.jobPosting.deleteMany(),
      db.resumeVariant.deleteMany(),
      db.searchProfile.deleteMany(),
      db.autofillRule.deleteMany(),
      db.eventLog.deleteMany(),
      db.setting.deleteMany(),
      db.profile.deleteMany(),
    ])

    return json({ ok: true })
  })
}
