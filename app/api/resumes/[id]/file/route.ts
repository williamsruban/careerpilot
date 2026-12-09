import { getPrisma } from '@/lib/db'
import { handle } from '@/lib/http'
import { inlineResumeMimeType } from '@/lib/resume/extract'
import { contentDisposition, resumeFileBytes } from '@/lib/resume/service'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

/**
 * Serve the exact file that was uploaded for one version. Ownership is checked
 * in the service, so a guessed id from another account is a 404.
 *
 * `?inline=1` asks the browser to render the file in place (the PDF preview in
 * the resume viewer). Without it the response is a normal attachment download.
 * Both paths stay private and uncached.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser()
    const { id } = await params
    const db = await getPrisma()
    const file = await resumeFileBytes(db, user.id, id)
    if (!file) return new Response('No file was stored for this version.', { status: 404 })

    const inline = new URL(request.url).searchParams.get('inline') === '1'
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        'content-type': inline ? inlineResumeMimeType(file.mimeType) : file.mimeType,
        'content-disposition': contentDisposition(file.filename, inline),
        'content-length': String(file.bytes.byteLength),
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'SAMEORIGIN',
        'cache-control': 'private, no-store',
      },
    })
  })
}
