import { AdminNav } from '@/components/AdminNav'
import { PageHead } from '@/components/ui'
import { listAudit } from '@/lib/audit'
import { getPrisma } from '@/lib/db'
import { isSuperAdmin } from '@/lib/roles'
import { requirePageAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

function targetLine(entry: { target: { name: string; email: string | null; id: string } | null; detail: Record<string, unknown> }): string {
  if (entry.target) return entry.target.name || entry.target.email || entry.target.id
  for (const key of ['jobId', 'planId', 'subscriptionId'] as const) {
    const value = entry.detail[key]
    if (typeof value === 'string' && value) return `${key.replace(/Id$/, '')} ${value}`
  }
  return 'removed'
}

function detailLine(detail: Record<string, unknown>): string {
  const parts = Object.entries(detail)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]) => `${key}: ${String(value)}`)
  return parts.join(' · ') || '—'
}

export default async function AdminAuditPage() {
  const admin = await requirePageAdmin()
  const db = await getPrisma()
  const audit = await listAudit(db, { limit: 200 })

  return (
    <>
      <AdminNav current="/admin/audit" superAdmin={isSuperAdmin(admin)} />
      <PageHead
        kicker="Administration"
        title="Audit logs"
        sub="Append-only history of account, plan and job actions. Ids and changed fields only; no secrets."
      />
      {audit.length === 0 ? (
        <p className="muted">No administrative changes yet.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Target</th>
                <th>Change</th>
              </tr>
            </thead>
            <tbody>
              {audit.map((entry) => (
                <tr key={entry.id}>
                  <td className="muted small">{new Date(entry.createdAt).toLocaleString('en-IN')}</td>
                  <td>{entry.actor?.name || entry.actor?.email || entry.actor?.id || 'removed'}</td>
                  <td>
                    <code>{entry.action}</code>
                  </td>
                  <td>{targetLine(entry)}</td>
                  <td className="muted small">{detailLine(entry.detail)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
