import { getPrisma } from '@/lib/db'
import { handle, json } from '@/lib/http'
import { listSharedWithUser, listSharedByUser, listAccessRequests } from '@/lib/jobs/sharing'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

/** Shared Jobs page data: received, sent and pending requests. */
export async function GET() {
  return handle(async () => {
    const user = await requireUser()
    const db = await getPrisma()
    const [sharedWithMe, sharedByMe, requests] = await Promise.all([
      listSharedWithUser(db, user.id),
      listSharedByUser(db, user.id),
      listAccessRequests(db, user.id),
    ])

    return json({
      sharedWithMe,
      sharedByMe: sharedByMe.map((share) => ({
        id: share.id,
        job: share.job,
        grantee: share.grantee,
        status: share.status,
        note: share.note,
        updatedAt: share.updatedAt.toISOString(),
      })),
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
