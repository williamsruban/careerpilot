import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const schema = z.object({ confirm: z.literal('DELETE') })

/** Deletes everything, in FK order. Deliberately awkward to call by accident. */
export async function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const parsed = schema.safeParse(await readJson(request))
    if (!parsed.success) return json({ error: 'Type DELETE to confirm.' }, { status: 400 })

    const db = await getPrisma()
    const where = { userId: user.id }
    await db.$transaction([
      db.matchScore.deleteMany({ where }),
      db.application.deleteMany({ where }),
      db.jobPosting.deleteMany({ where }),
      db.resumeVariant.deleteMany({ where }),
      db.searchProfile.deleteMany({ where }),
      db.autofillRule.deleteMany({ where }),
      db.eventLog.deleteMany({ where }),
      db.setting.deleteMany({ where }),
      db.profile.deleteMany({ where }),
    ])

    return json({ ok: true })
  })
}
