import { listAlerts, syncAlerts, unreadAlertCount } from '@/lib/alerts'
import { entitlementsForUser } from '@/lib/billing/usage'
import { getPrisma } from '@/lib/db'
import { handle, json } from '@/lib/http'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

/** Refresh from the user's own rows, then return the visible list. */
export async function GET() {
  return handle(async () => {
    const user = await requireUser()
    const db = await getPrisma()
    const { plan, entitlements } = await entitlementsForUser(db, user.id)
    const advanced = entitlements.jobAlerts === 'advanced'

    await syncAlerts(db, user.id, entitlements)
    const [alerts, unread] = await Promise.all([
      listAlerts(db, user.id, advanced),
      unreadAlertCount(db, user.id, advanced),
    ])

    return json({
      plan,
      advanced,
      unread,
      alerts: alerts.map((alert) => ({
        id: alert.id,
        kind: alert.kind,
        title: alert.title,
        body: alert.body,
        href: alert.href,
        advanced: alert.advanced,
        dueAt: alert.dueAt?.toISOString() ?? null,
        readAt: alert.readAt?.toISOString() ?? null,
        createdAt: alert.createdAt.toISOString(),
      })),
    })
  })
}
