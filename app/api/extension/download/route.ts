import { activePlan } from '@/lib/billing/usage'
import { getPrisma } from '@/lib/db'
import { buildExtensionZip } from '@/lib/extension/archive'
import { canUseExtension } from '@/lib/extension/access'
import { handle, HttpError } from '@/lib/http'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * Serves the Chrome extension to Pro customers (and admins, for support).
 *
 * The archive is built from `extension/` on the server, so the download cannot
 * drift from the source in the repository. `next.config.ts` traces that folder
 * into this function's bundle.
 */
export async function GET() {
  return handle(async () => {
    const user = await requireUser()
    const db = await getPrisma()
    const plan = await activePlan(db, user.id)

    if (!canUseExtension(plan, user)) {
      throw new HttpError(402, 'The browser extension is included with Pro.', {
        code: 'UPGRADE_REQUIRED',
        feature: 'extension',
        plan,
      })
    }

    const zip = buildExtensionZip()
    return new Response(new Uint8Array(zip), {
      headers: {
        'content-type': 'application/zip',
        'content-disposition': 'attachment; filename="careerpilot-extension.zip"',
        'content-length': String(zip.byteLength),
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, no-store',
      },
    })
  })
}
