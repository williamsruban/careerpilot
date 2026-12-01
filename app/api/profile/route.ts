import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { requireUser } from '@/lib/tenancy'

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
    const user = await requireUser()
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
      where: { userId: user.id },
      create: { userId: user.id, ...data },
      update: data,
    })

    await db.eventLog.create({ data: { userId: user.id, kind: 'profile.saved', detailJson: '{}' } })
    return json({ ok: true })
  })
}
