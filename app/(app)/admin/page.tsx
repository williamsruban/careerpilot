import { AdminNav } from '@/components/AdminNav'
import { AdminUsers } from '@/components/AdminUsers'
import { PageHead } from '@/components/ui'
import { adminStats, listAdminUsers } from '@/lib/admin'
import { listAudit } from '@/lib/audit'
import { getPrisma } from '@/lib/db'
import { isSuperAdmin } from '@/lib/roles'
import { requirePageAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

function when(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function targetLine(entry: { target: { name: string; email: string | null; id: string } | null; detail: Record<string, unknown> }): string {
  if (entry.target) return entry.target.name || entry.target.email || entry.target.id
  for (const key of ['jobId', 'planId', 'subscriptionId'] as const) {
    const value = entry.detail[key]
    if (typeof value === 'string' && value) return `${key.replace(/Id$/, '')} ${value}`
  }
  return 'system'
}

function detailLine(detail: Record<string, unknown>): string {
  const parts = Object.entries(detail)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]) => `${key}: ${String(value)}`)
  return parts.join(' · ') || '—'
}

export default async function AdminPage() {
  const admin = await requirePageAdmin()
  const db = await getPrisma()

  const [stats, users, audit] = await Promise.all([
    adminStats(db),
    listAdminUsers(db),
    listAudit(db, { limit: 40 }),
  ])

  return (
    <>
      <AdminNav current="/admin" superAdmin={isSuperAdmin(admin)} />
      <PageHead
        kicker="Administration"
        title="Overview"
        sub={`Signed in as ${admin.name || admin.id}. Account changes take effect immediately.`}
      />

      <div className="stats five" style={{ marginBottom: '1rem' }}>
        <div className="stat">
          <div className="k">Accounts</div>
          <div className="v">{stats.total}</div>
        </div>
        <div className="stat">
          <div className="k">Active</div>
          <div className="v">{stats.active}</div>
        </div>
        <div className="stat">
          <div className="k">Suspended</div>
          <div className="v">{stats.suspended}</div>
        </div>
        <div className="stat">
          <div className="k">Pro</div>
          <div className="v">{stats.pro}</div>
        </div>
        <div className="stat">
          <div className="k">Admins</div>
          <div className="v">{stats.admins}</div>
        </div>
      </div>

      <AdminUsers users={users} />

      <section className="panel">
        <div className="panel-head">
          <h2>Audit log</h2>
          <span className="hint">latest {audit.length}</span>
        </div>

        {audit.length === 0 ? (
          <p className="muted">No account changes yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Account</th>
                  <th>Change</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((entry) => (
                  <tr key={entry.id}>
                    <td className="muted small">{when(entry.createdAt)}</td>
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

        <p className="hint" style={{ marginTop: '0.75rem' }}>
          Only ids and the changed fields are recorded. Passwords, tokens and payment secrets are
          never written here.
        </p>
      </section>
    </>
  )
}
