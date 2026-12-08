import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { deleteJob, moderateJob, setJobFlags, updateAdminJob } from '@/lib/admin/jobs'
import { requireAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const patchSchema = z.object({
  title: z.string().trim().min(2).max(300).optional(),
  company: z.string().trim().min(1).max(200).optional(),
  location: z.string().trim().max(300).optional(),
  description: z.string().max(50_000).optional(),
  salaryNote: z.string().trim().max(200).optional(),
  visibility: z.enum(['PRIVATE', 'SHARED', 'PUBLIC']).optional(),
  featured: z.boolean().optional(),
  verified: z.boolean().optional(),
  moderation: z.enum(['APPROVED', 'REJECTED']).optional(),
})

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const actor = await requireAdmin()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })
    const { id } = await params
    const parsed = patchSchema.safeParse(await readJson<unknown>(request))
    if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? 'Check the changes.' }, { status: 400 })

    const db = await getPrisma()
    const { moderation, ...changes } = parsed.data

    if (moderation) {
      await moderateJob(db, actor.id, id, moderation)
    }
    if (Object.keys(changes).length > 0) {
      const flagsOnly = Object.keys(changes).every((key) => key === 'featured' || key === 'verified')
      if (flagsOnly) {
        await setJobFlags(db, actor.id, id, changes)
      } else {
        await updateAdminJob(db, actor.id, id, changes)
      }
    }
    return json({ ok: true })
  })
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const actor = await requireAdmin()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })
    const { id } = await params
    const db = await getPrisma()
    await deleteJob(db, actor.id, id)
    return json({ ok: true })
  })
}
