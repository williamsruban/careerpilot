import Link from 'next/link'
import { CancelSubscriptionButton } from '@/components/SubscriptionActions'
import { Empty, PageHead } from '@/components/ui'
import { formatInr } from '@/lib/billing/plans'
import { currentSubscription, expireDueSubscriptions } from '@/lib/billing/lifecycle'
import { getPrisma } from '@/lib/db'
import { requirePageUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

function when(value: Date | null): string {
  if (!value) return '—'
  return value.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

export default async function SubscriptionPage() {
  const user = await requirePageUser()
  const db = await getPrisma()
  await expireDueSubscriptions(db)

  const [subscription, payments, events] = await Promise.all([
    currentSubscription(db, user.id),
    db.payment.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
    db.subscriptionEvent.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
  ])

  const live =
    subscription &&
    (subscription.status === 'ACTIVE' || (subscription.status === 'PAST_DUE' && subscription.graceUntil && subscription.graceUntil > new Date()))

  return (
    <>
      <PageHead
        kicker="Billing"
        title="Subscription"
        sub="Your plan, the period you paid for, and every billing event. Plans are one-time orders, never silent auto-charges."
      >
        <Link href="/pricing" className="btn small">
          {live ? 'Extend or change plan' : 'See plans'}
        </Link>
      </PageHead>

      <div className="stack">
        <section className="panel">
          <div className="panel-head">
            <h2>{live ? `${subscription?.planKey} plan` : 'Free plan'}</h2>
            <span className="chip" data-tone={subscription?.status === 'PAST_DUE' ? 'warn' : live ? 'go' : undefined}>
              {subscription?.status?.toLowerCase() ?? 'active free'}
            </span>
          </div>

          {subscription ? (
            <div className="stats three">
              <div className="stat">
                <div className="k">Price this period</div>
                <div className="v">{subscription.amountSnapshot ? formatInr(subscription.amountSnapshot) : '—'}</div>
              </div>
              <div className="stat">
                <div className="k">Current period ends</div>
                <div className="v">{when(subscription.currentPeriodEnd)}</div>
              </div>
              <div className="stat">
                <div className="k">Renewal</div>
                <div className="v">{subscription.cancelAtPeriodEnd ? 'Ends' : 'Manual'}</div>
              </div>
            </div>
          ) : (
            <p className="muted">You are on the Free plan. Upgrade any time; your data and resumes stay.</p>
          )}

          {subscription?.status === 'PAST_DUE' && subscription.graceUntil ? (
            <p className="note warn" style={{ marginTop: '1rem' }}>
              The last renewal did not complete. Pro features stay available until {when(subscription.graceUntil)}.
            </p>
          ) : null}

          {live && !subscription?.cancelAtPeriodEnd ? (
            <div style={{ marginTop: '1rem' }}>
              <CancelSubscriptionButton />
              <p className="hint">Cancelling keeps the plan until the paid period ends.</p>
            </div>
          ) : null}
          {subscription?.cancelAtPeriodEnd ? (
            <p className="note" style={{ marginTop: '1rem' }}>
              This plan ends on {when(subscription.currentPeriodEnd)}. You can start a new plan before then.
            </p>
          ) : null}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Payments</h2>
            <span className="hint">{payments.length}</span>
          </div>
          {payments.length === 0 ? (
            <Empty title="No payments yet.">A receipt appears here after a successful checkout.</Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th>Reference</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((payment) => (
                    <tr key={payment.id}>
                      <td className="muted small">{when(payment.paidAt ?? payment.createdAt)}</td>
                      <td>{formatInr(payment.amount)}</td>
                      <td>
                        <span className="chip" data-tone={payment.status === 'CAPTURED' ? 'go' : undefined}>
                          {payment.status.toLowerCase()}
                        </span>
                      </td>
                      <td className="small muted">{payment.providerPaymentId}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Billing history</h2>
            <span className="hint">{events.length}</span>
          </div>
          {events.length === 0 ? (
            <Empty title="No billing events yet.">Purchases, renewals, grace periods and cancellations appear here.</Empty>
          ) : (
            <ul className="list">
              {events.map((event) => (
                <li key={event.id}>
                  <div className="what">
                    <strong>{event.kind.replaceAll('_', ' ').toLowerCase()}</strong>
                    <span className="muted small">{when(event.createdAt)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  )
}
