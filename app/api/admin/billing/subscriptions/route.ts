import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { adminCancelSubscription, listAdminSubscriptions } from '@/lib/admin/billing'
import { requireAdmin, requireSuperAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  return handle(async () => {
    await requireAdmin()
    const status = new URL(request.url).searchParams.get('status') ?? undefined
    const db = await getPrisma()
    return json({ subscriptions: await listAdminSubscriptions(db, { status }) })
  })
}

const schema = z.object({
  id: z.string().trim().min(1).max(60),
  immediate: z.boolean().optional().default(false),
})

/** Cancelling someone else's plan is a super-admin action and is audited. */
export async function PATCH(request: Request) {
  return handle(async () => {
    const actor = await requireSuperAdmin()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })
    const parsed = schema.safeParse(await readJson<unknown>(request))
    if (!parsed.success) return json({ error: 'Choose a subscription.' }, { status: 400 })
    const db = await getPrisma()
    await adminCancelSubscription(db, actor.id, parsed.data.id, parsed.data.immediate)
    return json({ ok: true })
  })
}
