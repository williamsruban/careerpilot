import { listAudit } from '@/lib/audit'
import { getPrisma } from '@/lib/db'
import { handle, json } from '@/lib/http'
import { requireAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

/** Owner-only audit trail. Summaries only; no secrets are stored or returned. */
export async function GET(request: Request) {
  return handle(async () => {
    await requireAdmin()
    const db = await getPrisma()
    const url = new URL(request.url)
    const rawLimit = Number(url.searchParams.get('limit') ?? '50')
    const limit = Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 50

    const entries = await listAudit(db, { limit })
    return json({ entries })
  })
}
