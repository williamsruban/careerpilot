import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const ALLOWED = new Set(['autofill.dailyCap'])

const schema = z.object({
  key: z.string().min(1).max(100),
  value: z.string().max(200),
})

export async function PATCH(request: Request) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const parsed = schema.safeParse(await readJson(request))
    if (!parsed.success) return json({ error: 'Malformed setting.' }, { status: 400 })
    if (!ALLOWED.has(parsed.data.key)) return json({ error: 'That setting is not editable.' }, { status: 400 })

    const db = await getPrisma()
    await db.setting.upsert({
      where: { userId_key: { userId: user.id, key: parsed.data.key } },
      create: { userId: user.id, key: parsed.data.key, value: parsed.data.value },
      update: { value: parsed.data.value },
    })

    return json({ ok: true })
  })
}
