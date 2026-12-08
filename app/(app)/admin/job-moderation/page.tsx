import { AdminJobActions } from '@/components/AdminJobActions'
import { AdminNav } from '@/components/AdminNav'
import { Empty, PageHead } from '@/components/ui'
import { listAdminJobs } from '@/lib/admin/jobs'
import { getPrisma } from '@/lib/db'
import { requirePageAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export default async function AdminModerationPage() {
  await requirePageAdmin()
  const db = await getPrisma()
  const [pending, recent] = await Promise.all([
    listAdminJobs(db, { origin: 'USER', moderationStatus: 'PENDING' }),
    listAdminJobs(db, { origin: 'USER', visibility: 'PUBLIC' }),
  ])

  return (
    <>
      <AdminNav current="/admin/job-moderation" superAdmin={false} />
      <PageHead
        kicker="Administration"
        title="Job moderation"
        sub="Customer jobs stay private until their owner asks to publish them. Approving makes one discoverable; rejecting hides it again."
      />

      <section className="panel" style={{ marginBottom: '1rem' }}>
        <div className="panel-head">
          <h2>Awaiting review</h2>
          <span className="hint">{pending.length}</span>
        </div>
        {pending.length === 0 ? (
          <Empty title="Nothing is waiting.">New public submissions appear here.</Empty>
        ) : (
          <ul className="list">
            {pending.map((job) => (
              <li key={job.id}>
                <div className="what">
                  <strong>{job.title}</strong>
                  <span>
                    {job.company} · {job.location || 'location not set'} · submitted by {job.owner?.name ?? 'removed account'}
                  </span>
                  {job.externalUrl ? (
                    <a href={job.externalUrl} target="_blank" rel="noreferrer noopener" className="small">
                      Open posting ↗
                    </a>
                  ) : null}
                </div>
                <AdminJobActions jobId={job.id} featured={job.featured} verified={job.verified} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Public customer jobs</h2>
          <span className="hint">{recent.length}</span>
        </div>
        {recent.length === 0 ? (
          <Empty title="No public customer jobs.">Approved listings will appear here.</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Owner</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((job) => (
                  <tr key={job.id}>
                    <td>
                      <strong>{job.title}</strong>
                      <div className="small muted">{job.company}</div>
                    </td>
                    <td className="small">{job.owner?.name ?? 'removed'}</td>
                    <td>
                      <span className="chip" data-tone={job.moderationStatus === 'APPROVED' ? 'go' : 'warn'}>
                        {job.moderationStatus.toLowerCase()}
                      </span>
                    </td>
                    <td>
                      <AdminJobActions jobId={job.id} featured={job.featured} verified={job.verified} />
                    </td>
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
