import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const schema = z
  .object({
    read: z.boolean().optional(),
    dismissed: z.boolean().optional(),
  })
  .refine((value) => value.read !== undefined || value.dismissed !== undefined, {
    message: 'Nothing to change.',
  })

/** Read or dismiss one alert. The owner check is part of the update filter. */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const { id } = await params
    const parsed = schema.safeParse(await readJson(request))
    if (!parsed.success) return json({ error: 'Nothing to change.' }, { status: 400 })

    const now = new Date()
    const data: { readAt?: Date; dismissedAt?: Date } = {}
    if (parsed.data.read === true) data.readAt = now
    if (parsed.data.dismissed === true) data.dismissedAt = now

    const db = await getPrisma()
    const result = await db.alert.updateMany({ where: { id, userId: user.id }, data })
    if (result.count === 0) return json({ error: 'No such alert.' }, { status: 404 })

    return json({ ok: true })
  })
}
