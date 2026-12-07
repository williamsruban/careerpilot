import { getPrisma } from '@/lib/db'
import { revokeExtensionToken } from '@/lib/extension-tokens'
import { HttpError, handle, isAllowedOrigin, json } from '@/lib/http'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return handle(async () => {
    if (!isAllowedOrigin(request)) throw new HttpError(403, 'Origin not allowed.')
    const user = await requireUser()
    const { id } = await params
    const db = await getPrisma()
    await revokeExtensionToken(db, user.id, id)
    return json({ ok: true })
  })
}
