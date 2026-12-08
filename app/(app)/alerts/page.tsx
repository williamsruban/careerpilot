import Link from 'next/link'
import { AlertList, type AlertView } from '@/components/AlertList'
import { Empty, PageHead } from '@/components/ui'
import { listAlerts, syncAlerts, unreadAlertCount } from '@/lib/alerts'
import { entitlementsForUser } from '@/lib/billing/usage'
import { getPrisma } from '@/lib/db'
import { requirePageUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export default async function AlertsPage() {
  const user = await requirePageUser()
  const db = await getPrisma()
  const { plan, entitlements } = await entitlementsForUser(db, user.id)
  const advanced = entitlements.jobAlerts === 'advanced'

  await syncAlerts(db, user.id, entitlements)

  const [alerts, unread, notices] = await Promise.all([
    listAlerts(db, user.id, advanced),
    unreadAlertCount(db, user.id, advanced),
    db.notification.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
  ])

  const views: AlertView[] = alerts.map((alert) => ({
    id: alert.id,
    kind: alert.kind,
    title: alert.title,
    body: alert.body,
    href: alert.href,
    advanced: alert.advanced,
    dueAt: alert.dueAt?.toISOString() ?? null,
    readAt: alert.readAt?.toISOString() ?? null,
    createdAt: alert.createdAt.toISOString(),
  }))

  return (
    <>
      <PageHead
        kicker={`${unread} unread · ${plan} alerts`}
        title="Alerts"
        sub="Derived from your own pipeline. Deadlines and stale applications are on every plan; strong new matches are a Pro alert."
      >
        <Link className="btn secondary small" href="/pipeline">
          Open pipeline
        </Link>
      </PageHead>

      <section className="panel">
        <div className="panel-head">
          <h2>What needs a decision</h2>
          <span className="hint">{alerts.length} open</span>
        </div>

        {views.length === 0 ? (
          <Empty title="Nothing is waiting on you.">
            Add a next action to an application, or capture a job on Pro to see a strong-match alert.
          </Empty>
        ) : (
          <AlertList alerts={views} />
        )}
      </section>

      {!advanced ? (
        <p className="note">
          Basic alerts cover deadlines and stale applications. Pro adds strong-match suggestions for
          captured jobs you have not tracked yet.
        </p>
      ) : null}

      <section className="panel" style={{ marginTop: '1rem' }}>
        <div className="panel-head">
          <h2>Notices</h2>
          <span className="hint">
            {notices.filter((notice) => !notice.readAt).length} unread · {notices.length} recent
          </span>
        </div>
        {notices.length === 0 ? (
          <Empty title="No notices yet.">
            Plan changes, payment problems and job moderation decisions appear here.
          </Empty>
        ) : (
          <ul className="list">
            {notices.map((notice) => (
              <li key={notice.id}>
                <div className="what">
                  <strong>
                    {notice.href ? <Link href={notice.href}>{notice.title}</Link> : notice.title}{' '}
                    {!notice.readAt ? <span className="chip" data-tone="warn">new</span> : null}
                  </strong>
                  {notice.body ? <span>{notice.body}</span> : null}
                  <span className="small muted">
                    {notice.createdAt.toLocaleString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}
