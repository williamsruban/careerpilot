import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { requestJobAccess } from '@/lib/jobs/sharing'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const schema = z.object({ message: z.string().trim().max(500).optional() })

/** Ask the owner for access to a job that is not visible to this account. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })
    const { id } = await params
    const parsed = schema.safeParse(await readJson<unknown>(request))
    const db = await getPrisma()
    const result = await requestJobAccess(db, user.id, id, parsed.success ? parsed.data.message : undefined)
    return json({ ok: true, ...result }, { status: 201 })
  })
}
