import { AdminNav } from '@/components/AdminNav'
import { Empty, PageHead } from '@/components/ui'
import { listAdminJobs, listSharingActivity } from '@/lib/admin/jobs'
import { getPrisma } from '@/lib/db'
import { requirePageAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export default async function AdminSharingPage() {
  await requirePageAdmin()
  const db = await getPrisma()
  const [activity, publicJobs] = await Promise.all([
    listSharingActivity(db),
    listAdminJobs(db, { visibility: 'PUBLIC' }),
  ])

  return (
    <>
      <AdminNav current="/admin/sharing" superAdmin={false} />
      <PageHead
        kicker="Administration"
        title="Sharing permissions"
        sub="Who published a job and every share, request and approval event."
      />

      <div className="stats three" style={{ marginBottom: '1rem' }}>
        <div className="stat">
          <div className="k">Public jobs</div>
          <div className="v">{publicJobs.length}</div>
        </div>
        <div className="stat">
          <div className="k">Recorded events</div>
          <div className="v">{activity.length}</div>
        </div>
        <div className="stat">
          <div className="k">Platform jobs</div>
          <div className="v">{publicJobs.filter((job) => job.origin === 'ADMIN').length}</div>
        </div>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2>Activity</h2>
          <span className="hint">latest {activity.length}</span>
        </div>
        {activity.length === 0 ? (
          <Empty title="No sharing activity yet.">Shares and access decisions are recorded here.</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Event</th>
                  <th>Job</th>
                  <th>Actor</th>
                </tr>
              </thead>
              <tbody>
                {activity.map((entry) => (
                  <tr key={entry.id}>
                    <td className="small muted">{new Date(entry.createdAt).toLocaleString('en-IN')}</td>
                    <td>
                      <code>{entry.kind}</code>
                    </td>
                    <td className="small">{entry.jobTitle}</td>
                    <td className="small muted">{entry.actor?.name ?? 'system'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}
