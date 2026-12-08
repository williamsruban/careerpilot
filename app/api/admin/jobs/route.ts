import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { createAdminJob, listAdminJobs } from '@/lib/admin/jobs'
import { requireAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  return handle(async () => {
    await requireAdmin()
    const url = new URL(request.url)
    const db = await getPrisma()
    const jobs = await listAdminJobs(db, {
      origin: (url.searchParams.get('origin') as 'USER' | 'ADMIN' | 'APIFY' | null) ?? undefined,
      visibility: (url.searchParams.get('visibility') as 'PRIVATE' | 'SHARED' | 'PUBLIC' | null) ?? undefined,
      moderationStatus:
        (url.searchParams.get('moderationStatus') as 'APPROVED' | 'PENDING' | 'REJECTED' | null) ?? undefined,
      query: url.searchParams.get('q') ?? undefined,
    })
    return json({ jobs })
  })
}

const createSchema = z.object({
  title: z.string().trim().min(2).max(300),
  company: z.string().trim().min(1).max(200),
  location: z.string().trim().max(300).optional(),
  description: z.string().max(50_000).optional(),
  url: z.string().url().max(2000).optional(),
  salaryNote: z.string().trim().max(200).optional(),
  visibility: z.enum(['PRIVATE', 'SHARED', 'PUBLIC']).optional(),
  featured: z.boolean().optional(),
  verified: z.boolean().optional(),
})

export async function POST(request: Request) {
  return handle(async () => {
    const actor = await requireAdmin()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })
    const parsed = createSchema.safeParse(await readJson<unknown>(request))
    if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? 'Check the job.' }, { status: 400 })
    const db = await getPrisma()
    const job = await createAdminJob(db, actor.id, parsed.data)
    return json({ ok: true, id: job.id }, { status: 201 })
  })
}
