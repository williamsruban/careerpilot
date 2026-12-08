import { AdminNav } from '@/components/AdminNav'
import { AdminPlanEditor } from '@/components/AdminPlanEditor'
import { PageHead } from '@/components/ui'
import { listAdminPlans } from '@/lib/admin/billing'
import { formatInr } from '@/lib/billing/plans'
import { getPrisma } from '@/lib/db'
import { requirePageSuperAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export default async function AdminPlansPage() {
  const admin = await requirePageSuperAdmin()
  const db = await getPrisma()
  const plans = await listAdminPlans(db)

  return (
    <>
      <AdminNav current="/admin/plans" superAdmin />
      <PageHead
        kicker="Super admin"
        title="Plans"
        sub="Prices and limits are versioned. A change applies to new checkouts, never to a period already paid for."
      />

      {plans.length === 0 ? (
        <p className="note warn">Run `npm run db:billing:seed` to create the plan catalogue.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Plan</th>
                <th>Interval</th>
                <th className="num">Latest price</th>
                <th className="num">Subscribers</th>
                <th>State</th>
                <th>Change</th>
              </tr>
            </thead>
            <tbody>
              {plans.map((plan) => (
                <tr key={plan.id}>
                  <td>
                    <strong>{plan.name}</strong>
                    <div className="small muted">{plan.key}</div>
                  </td>
                  <td>{plan.interval.toLowerCase()}</td>
                  <td className="num">
                    {formatInr(plan.latestAmount)}
                    <div className="small muted">v{plan.latestVersion || '—'}</div>
                  </td>
                  <td className="num">{plan.subscriberCount}</td>
                  <td>
                    <span className="chip" data-tone={plan.active ? 'go' : undefined}>
                      {plan.active ? 'on sale' : 'disabled'}
                    </span>
                  </td>
                  <td>
                    <AdminPlanEditor plan={plan} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="hint" style={{ marginTop: '0.75rem' }}>
        Signed in as {admin.name || admin.id}. Every version change is written to the audit log.
      </p>
    </>
  )
}
