import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { listSharedByUser, revokeJobShare, shareJob } from '@/lib/jobs/sharing'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const shareSchema = z
  .object({
    granteeEmail: z.string().trim().email().max(200).optional(),
    granteeId: z.string().trim().max(60).optional(),
    note: z.string().trim().max(400).optional(),
  })
  .refine((value) => Boolean(value.granteeEmail || value.granteeId), {
    message: 'Enter the account to share with.',
  })

const revokeSchema = z.object({ granteeId: z.string().trim().min(1).max(60) })

/** Grant read access to a job the signed-in user owns. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })
    const { id } = await params
    const parsed = shareSchema.safeParse(await readJson<unknown>(request))
    if (!parsed.success) {
      return json({ error: parsed.error.issues[0]?.message ?? 'Check the recipient.' }, { status: 400 })
    }
    const db = await getPrisma()
    const result = await shareJob(db, user.id, id, parsed.data)
    return json({ ok: true, ...result }, { status: 201 })
  })
}

/** Revoke one recipient's access. Their saved copy is untouched. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })
    const { id } = await params
    const parsed = revokeSchema.safeParse(await readJson<unknown>(request))
    if (!parsed.success) return json({ error: 'Choose who to remove.' }, { status: 400 })
    const db = await getPrisma()
    await revokeJobShare(db, user.id, id, parsed.data.granteeId)
    return json({ ok: true })
  })
}

/** Sharing history for the owner, used by the job detail panel. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser()
    const { id } = await params
    const db = await getPrisma()
    const job = await db.jobPosting.findFirst({ where: { id, userId: user.id }, select: { id: true } })
    if (!job) return json({ error: 'No such job.' }, { status: 404 })
    const shares = (await listSharedByUser(db, user.id)).filter((share) => share.job.id === id)
    return json({
      shares: shares.map((share) => ({
        id: share.id,
        grantee: share.grantee,
        status: share.status,
        note: share.note,
        updatedAt: share.updatedAt.toISOString(),
      })),
    })
  })
}
