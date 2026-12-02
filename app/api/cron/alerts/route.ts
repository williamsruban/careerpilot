import { cronAuthorized } from '@/lib/cron'
import { syncAlertsForAllUsers } from '@/lib/alerts'
import { getPrisma } from '@/lib/db'
import { handle, json } from '@/lib/http'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Daily alert refresh, invoked by Vercel Cron (see `vercel.json`).
 *
 * The session guard does not apply here: this is a machine endpoint, protected
 * by `CRON_SECRET`. It returns counts only, never user rows.
 */
export async function GET(request: Request) {
  return handle(async () => {
    const auth = cronAuthorized(request.headers, {
      secret: process.env.CRON_SECRET,
      nodeEnv: process.env.NODE_ENV,
    })
    if (!auth.ok) return json({ error: auth.reason }, { status: auth.status })

    const db = await getPrisma()
    const result = await syncAlertsForAllUsers(db)
    return json({ ok: true, ...result })
  })
}
