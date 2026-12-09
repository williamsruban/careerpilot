import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import {
  activateResumeVersion,
  deleteResumeVariant,
  listResumeSkills,
  summarizeVariant,
  updateResumeVariant,
} from '@/lib/resume/service'
import { recomputeAll } from '@/lib/scoring-service'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const patchSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    content: z.string().min(40).optional(),
    isDefault: z.boolean().optional(),
    activate: z.boolean().optional(),
    skills: z.array(z.string().trim().min(1).max(60)).max(100).optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.content !== undefined ||
      value.isDefault !== undefined ||
      value.activate !== undefined ||
      value.skills !== undefined,
    { message: 'Nothing to change.' },
  )

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser()
    const { id } = await params
    const db = await getPrisma()

    const variant = await db.resumeVariant.findFirst({ where: { id, userId: user.id } })
    if (!variant) return json({ error: 'No such resume.' }, { status: 404 })

    return json({
      resume: summarizeVariant(variant),
      skills: await listResumeSkills(db, user.id, id),
    })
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
    const { activate, ...changes } = parsed.data
    let variant = await updateResumeVariant(db, user.id, id, changes)

    let rescored: number | null = null
    if (activate === true && !variant.isDefault) {
      variant = await activateResumeVersion(db, user.id, id)
    }
    if (activate === true) {
      // Jobs are scored against the profile; refresh them after an activation.
      rescored = await recomputeAll(db, user.id)
    }

    return json({ ok: true, resume: summarizeVariant(variant), rescored })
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
