import Link from 'next/link'
import { AdminNav } from '@/components/AdminNav'
import { PageHead } from '@/components/ui'
import { listAdminPlans, listPlanVersions } from '@/lib/admin/billing'
import { formatInr } from '@/lib/billing/plans'
import { getPrisma } from '@/lib/db'
import { requirePageSuperAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export default async function AdminPlanVersionsPage({
  searchParams,
}: {
  searchParams: Promise<{ planId?: string }>
}) {
  await requirePageSuperAdmin()
  const { planId } = await searchParams
  const db = await getPrisma()
  const plans = await listAdminPlans(db)
  const selected = planId ? plans.find((plan) => plan.id === planId) : plans[0]
  const versions = selected ? await listPlanVersions(db, selected.id) : []

  return (
    <>
      <AdminNav current="/admin/plan-versions" superAdmin />
      <PageHead
        kicker="Super admin"
        title="Plan versions"
        sub="Each version freezes a price and its limits. Subscriptions reference the version they paid for."
      />

      <div className="panel" style={{ marginBottom: '1rem' }}>
        <div className="panel-head">
          <h2>Choose a plan</h2>
        </div>
        <div className="form-actions" style={{ marginTop: 0 }}>
          {plans.map((plan) => (
            <Link
              key={plan.id}
              href={`/admin/plan-versions?planId=${plan.id}`}
              className={plan.id === selected?.id ? 'btn small' : 'btn ghost small'}
            >
              {plan.key} · {plan.interval.toLowerCase()}
            </Link>
          ))}
        </div>
      </div>

      {versions.length === 0 ? (
        <p className="muted">No versions for this plan yet.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Version</th>
                <th className="num">Price</th>
                <th>Limits</th>
                <th>Note</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {versions.map((version) => (
                <tr key={version.id}>
                  <td>
                    v{version.version} {version.active ? <span className="chip" data-tone="go">active</span> : null}
                  </td>
                  <td className="num">{formatInr(version.amount)}</td>
                  <td className="small">
                    {version.entitlements
                      ? `${version.entitlements.jobsPerDay}/day · ${version.entitlements.resumeProfiles} resumes · ${version.entitlements.resumeTailoringPerMonth} tailorings`
                      : 'unreadable snapshot'}
                  </td>
                  <td className="small muted">{version.note ?? '—'}</td>
                  <td className="small muted">{new Date(version.createdAt).toLocaleString('en-IN')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
