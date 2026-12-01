import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { HttpError, handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { requireUser } from '@/lib/tenancy'
import { PIPELINE_STAGES, nextActionFor, type Stage } from '@/lib/reminders'

export const dynamic = 'force-dynamic'

const patchSchema = z.object({
  status: z.enum(PIPELINE_STAGES).optional(),
  notes: z.string().max(4000).nullable().optional(),
  nextActionAt: z.string().datetime().nullable().optional(),
  coverLetterMd: z.string().max(8000).nullable().optional(),
  resumeVariantId: z.string().nullable().optional(),
})

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const { id } = await context.params
    const parsed = patchSchema.safeParse(await readJson(request))
    if (!parsed.success) return json({ error: 'Nothing recognisable to change.' }, { status: 400 })

    const db = await getPrisma()
    const current = await db.application.findFirst({ where: { id, userId: user.id } })
    if (!current) throw new HttpError(404, 'That application is gone.')

    const data: Record<string, unknown> = {}
    const input = parsed.data

    if (input.resumeVariantId !== undefined && input.resumeVariantId !== null) {
      const variant = await db.resumeVariant.findFirst({
        where: { id: input.resumeVariantId, userId: user.id },
        select: { id: true },
      })
      if (!variant) return json({ error: 'No such resume.' }, { status: 404 })
    }

    if (input.status) {
      data.status = input.status
      const explicitNext = input.nextActionAt !== undefined
      if (!explicitNext) data.nextActionAt = nextActionFor(input.status as Stage)
      if (input.status === 'APPLIED' && !current.appliedAt) data.appliedAt = new Date()
    }
    if (input.notes !== undefined) data.notes = input.notes
    if (input.coverLetterMd !== undefined) data.coverLetterMd = input.coverLetterMd
    if (input.resumeVariantId !== undefined) data.resumeVariantId = input.resumeVariantId
    if (input.nextActionAt !== undefined) {
      data.nextActionAt = input.nextActionAt ? new Date(input.nextActionAt) : null
    }

    const application = await db.application.update({ where: { id }, data })

    await db.eventLog.create({
      data: {
        userId: user.id,
        kind: 'application.updated',
        detailJson: JSON.stringify({ applicationId: id, status: application.status }),
      },
    })

    return json(application)
  })
}
