import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson, requireSession } from '@/lib/http'

export const dynamic = 'force-dynamic'

const schema = z.object({
  fullName: z.string().max(200).optional(),
  email: z.string().max(200).optional(),
  phone: z.string().max(60).optional(),
  city: z.string().max(120).optional(),
  headline: z.string().max(300).optional(),
  summary: z.string().max(4000).optional(),
  links: z.record(z.string(), z.string()).optional(),
})

export async function PUT(request: Request) {
  return handle(async () => {
    await requireSession()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const parsed = schema.safeParse(await readJson(request))
    if (!parsed.success) return json({ error: 'Check the profile fields.' }, { status: 400 })

    const { links, ...rest } = parsed.data
    const data = {
      ...rest,
      ...(links ? { linksJson: JSON.stringify(links) } : {}),
    }

    const db = await getPrisma()
    await db.profile.upsert({
      where: { id: 'owner' },
      create: { id: 'owner', ...data },
      update: data,
    })

    await db.eventLog.create({ data: { kind: 'profile.saved', detailJson: '{}' } })
    return json({ ok: true })
  })
}
