import { getPrisma } from '@/lib/db'
import { handle } from '@/lib/http'
import { resumeFileBytes } from '@/lib/resume/service'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

/**
 * Download the exact file that was uploaded for one version. Ownership is
 * checked in the service, so a guessed id from another account is a 404.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser()
    const { id } = await params
    const db = await getPrisma()
    const file = await resumeFileBytes(db, user.id, id)
    if (!file) return new Response('No file was stored for this version.', { status: 404 })

    return new Response(new Uint8Array(file.bytes), {
      headers: {
        'content-type': file.mimeType,
        'content-disposition': `attachment; filename="${file.filename.replace(/["\\]/g, '')}"`,
        'cache-control': 'private, no-store',
      },
    })
  })
}
