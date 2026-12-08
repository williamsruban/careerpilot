import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { isAdminRole } from '@/lib/roles'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const schema = z.object({ visibility: z.enum(['PRIVATE', 'SHARED', 'PUBLIC']) })

/**
 * Change who can see a job. A customer's public listing waits for moderation;
 * an administrator's job is approved immediately. The owner can always revert
 * to private, which also takes it out of discovery.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const { id } = await params
    const parsed = schema.safeParse(await readJson<unknown>(request))
    if (!parsed.success) return json({ error: 'Choose private, shared or public.' }, { status: 400 })

    const db = await getPrisma()
    const job = await db.jobPosting.findFirst({ where: { id, userId: user.id } })
    if (!job) return json({ error: 'No such job.' }, { status: 404 })

    const publicByUser = parsed.data.visibility === 'PUBLIC' && !isAdminRole(user.role)
    const updated = await db.jobPosting.update({
      where: { id: job.id },
      data: {
        visibility: parsed.data.visibility,
        moderationStatus: publicByUser ? 'PENDING' : 'APPROVED',
      },
    })

    await db.jobActivity.create({
      data: {
        jobId: job.id,
        actorId: user.id,
        kind: 'visibility_changed',
        detailJson: JSON.stringify({ from: job.visibility, to: parsed.data.visibility }),
      },
    })

    return json({
      ok: true,
      visibility: updated.visibility,
      moderationStatus: updated.moderationStatus,
      awaitingModeration: publicByUser,
    })
  })
}
