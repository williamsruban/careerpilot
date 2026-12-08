import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { editPlan, listPlanVersions, setPlanActive } from '@/lib/admin/billing'
import { requireAdmin, requireSuperAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const patchSchema = z.object({
  amount: z.number().int().min(0).max(10_000_000).optional(),
  entitlements: z.unknown().optional(),
  note: z.string().trim().max(200).optional(),
  active: z.boolean().optional(),
})

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    await requireAdmin()
    const { id } = await params
    const db = await getPrisma()
    return json({ versions: await listPlanVersions(db, id) })
  })
}

/** A price or limit change appends an immutable version; `active` toggles sale. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const actor = await requireSuperAdmin()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })
    const { id } = await params
    const parsed = patchSchema.safeParse(await readJson<unknown>(request))
    if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? 'Check the values.' }, { status: 400 })

    const db = await getPrisma()

    if (parsed.data.active !== undefined && parsed.data.amount === undefined) {
      await setPlanActive(db, actor.id, id, parsed.data.active)
      return json({ ok: true })
    }

    if (parsed.data.amount === undefined || parsed.data.entitlements === undefined) {
      return json({ error: 'A price and feature limits are required.' }, { status: 400 })
    }

    const result = await editPlan(db, actor.id, id, {
      amount: parsed.data.amount,
      entitlements: parsed.data.entitlements,
      note: parsed.data.note,
    })
    if (parsed.data.active !== undefined) {
      await setPlanActive(db, actor.id, id, parsed.data.active)
    }
    return json({ ok: true, ...result })
  })
}
