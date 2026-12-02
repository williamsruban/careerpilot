import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import {
  deleteResumeVariant,
  summarizeVariant,
  updateResumeVariant,
} from '@/lib/resume/service'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const patchSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    content: z.string().min(40).optional(),
    isDefault: z.boolean().optional(),
  })
  .refine(
    (value) => value.name !== undefined || value.content !== undefined || value.isDefault !== undefined,
    { message: 'Nothing to change.' },
  )

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser()
    const { id } = await params
    const db = await getPrisma()

    const variant = await db.resumeVariant.findFirst({ where: { id, userId: user.id } })
    if (!variant) return json({ error: 'No such resume.' }, { status: 404 })

    return json({ resume: summarizeVariant(variant) })
  })
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const { id } = await params
    const parsed = patchSchema.safeParse(await readJson(request))
    if (!parsed.success) {
      return json(
        { error: parsed.error.issues[0]?.message ?? 'Nothing to change.' },
        { status: 400 },
      )
    }

    const db = await getPrisma()
    const variant = await updateResumeVariant(db, user.id, id, parsed.data)
    return json({ ok: true, resume: summarizeVariant(variant) })
  })
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const { id } = await params
    const db = await getPrisma()
    await deleteResumeVariant(db, user.id, id)
    return json({ ok: true })
  })
}
