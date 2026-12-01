import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const schema = z.object({
  id: z.string().min(1),
  enabled: z.boolean().optional(),
  verified: z.boolean().optional(),
})

export async function PATCH(request: Request) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const parsed = schema.safeParse(await readJson(request))
    if (!parsed.success) return json({ error: 'Malformed rule.' }, { status: 400 })

    const db = await getPrisma()
    const { id, ...changes } = parsed.data
    const current = await db.autofillRule.findFirst({ where: { id, userId: user.id }, select: { id: true } })
    if (!current) return json({ error: 'No such rule.' }, { status: 404 })
    const rule = await db.autofillRule.update({ where: { id }, data: changes })
    return json(rule)
  })
}

export async function GET() {
  return handle(async () => {
    const user = await requireUser()
    const db = await getPrisma()
    return json(await db.autofillRule.findMany({ where: { userId: user.id }, orderBy: { host: 'asc' } }))
  })
}
