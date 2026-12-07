import { z } from 'zod'
import { setUserRole, setUserStatus } from '@/lib/admin'
import { getPrisma } from '@/lib/db'
import { HttpError, handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { requireAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const patchSchema = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED', 'DEACTIVATED']).optional(),
  role: z.enum(['USER', 'ADMIN']).optional(),
})

/**
 * Change one account's status or role.
 *
 * Only the verified admin's user id is used as the actor. A caller cannot pass
 * an actor id, and the service re-checks the ADMIN role inside its transaction.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return handle(async () => {
    if (!isAllowedOrigin(request)) throw new HttpError(403, 'Origin not allowed.')
    const actor = await requireAdmin()
    const { id } = await params
    const parsed = patchSchema.safeParse(await readJson<unknown>(request))
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Unknown change.')
    }
    const body = parsed.data

    const fields = Number(body.status !== undefined) + Number(body.role !== undefined)
    if (fields !== 1) {
      throw new HttpError(400, 'Send exactly one of status or role.')
    }

    const db = await getPrisma()
    const user =
      body.status !== undefined
        ? await setUserStatus(db, actor.id, id, body.status)
        : await setUserRole(db, actor.id, id, body.role as 'USER' | 'ADMIN')

    return json({ user })
  })
}
