import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { decideAccessRequest, listAccessRequests } from '@/lib/jobs/sharing'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const schema = z.object({
  id: z.string().trim().min(1).max(60),
  action: z.enum(['approve', 'reject']),
})

/** Owner's queue of access requests. */
export async function GET() {
  return handle(async () => {
    const user = await requireUser()
    const db = await getPrisma()
    const requests = await listAccessRequests(db, user.id)
    return json({
      requests: requests.map((request) => ({
        id: request.id,
        status: request.status,
        message: request.message,
        createdAt: request.createdAt.toISOString(),
        job: request.job,
        requester: request.requester,
      })),
    })
  })
}

/** Approve or reject one request; approval grants a JobPermission. */
export async function PATCH(request: Request) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })
    const parsed = schema.safeParse(await readJson<unknown>(request))
    if (!parsed.success) return json({ error: 'Choose a request and an action.' }, { status: 400 })

    const db = await getPrisma()
    const result = await decideAccessRequest(db, user.id, parsed.data.id, parsed.data.action === 'approve')
    return json({ ok: true, ...result })
  })
}
