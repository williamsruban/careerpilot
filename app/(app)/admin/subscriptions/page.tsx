import { AdminNav } from '@/components/AdminNav'
import { AdminCancelSubscription } from '@/components/AdminSubscriptionActions'
import { Empty, PageHead } from '@/components/ui'
import { listAdminSubscriptions } from '@/lib/admin/billing'
import { formatInr } from '@/lib/billing/plans'
import { getPrisma } from '@/lib/db'
import { isSuperAdmin } from '@/lib/roles'
import { requirePageAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

function when(value: string | null): string {
  return value ? new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
}

export default async function AdminSubscriptionsPage() {
  const admin = await requirePageAdmin()
  const db = await getPrisma()
  const subscriptions = await listAdminSubscriptions(db)
  const superAdmin = isSuperAdmin(admin)

  return (
    <>
      <AdminNav current="/admin/subscriptions" superAdmin={superAdmin} />
      <PageHead
        kicker="Administration"
        title="Subscriptions"
        sub="Every plan period and the exact version and amount each customer agreed to."
      />

      {subscriptions.length === 0 ? (
        <Empty title="No subscriptions yet.">Paid checkouts appear here.</Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Plan</th>
                <th className="num">Paid</th>
                <th>Status</th>
                <th>Period</th>
                <th>{superAdmin ? 'Actions' : ''}</th>
              </tr>
            </thead>
            <tbody>
              {subscriptions.map((subscription) => (
                <tr key={subscription.id}>
                  <td>
                    <strong>{subscription.user.name}</strong>
                    <div className="small muted">{subscription.user.email ?? subscription.user.id}</div>
                  </td>
                  <td>
                    {subscription.planKey} · {subscription.interval.toLowerCase()}
                    <div className="small muted">v{subscription.planVersion ?? '—'}</div>
                  </td>
                  <td className="num">{subscription.amountSnapshot ? formatInr(subscription.amountSnapshot) : '—'}</td>
                  <td>
                    <span className="chip" data-tone={subscription.status === 'ACTIVE' ? 'go' : subscription.status === 'PAST_DUE' ? 'warn' : undefined}>
                      {subscription.status.toLowerCase()}
                    </span>
                    {subscription.graceUntil ? <div className="small muted">grace to {when(subscription.graceUntil)}</div> : null}
                  </td>
                  <td className="small muted">
                    {when(subscription.currentPeriodStart)} → {when(subscription.currentPeriodEnd)}
                  </td>
                  <td>
                    {superAdmin && (subscription.status === 'ACTIVE' || subscription.status === 'PAST_DUE') ? (
                      <AdminCancelSubscription id={subscription.id} />
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
