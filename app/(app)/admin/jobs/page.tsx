import { AdminJobActions } from '@/components/AdminJobActions'
import { AdminJobCreator } from '@/components/AdminJobCreator'
import { AdminNav } from '@/components/AdminNav'
import { Empty, PageHead } from '@/components/ui'
import { listAdminJobs } from '@/lib/admin/jobs'
import { getPrisma } from '@/lib/db'
import { requirePageAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export default async function AdminJobsPage() {
  await requirePageAdmin()
  const db = await getPrisma()
  const jobs = await listAdminJobs(db, { origin: 'ADMIN' })

  return (
    <>
      <AdminNav current="/admin/jobs" superAdmin={false} />
      <PageHead
        kicker="Administration"
        title="Platform jobs"
        sub="Curated roles created by an administrator. These are approved immediately and stay separate from customer captures."
      />

      <AdminJobCreator />

      {jobs.length === 0 ? (
        <Empty title="No platform jobs yet.">Create one above to publish a curated role.</Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Role</th>
                <th>Visibility</th>
                <th>Flags</th>
                <th>Created</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => (
                <tr key={job.id}>
                  <td>
                    <strong>{job.title}</strong>
                    <div className="small muted">{job.company} · {job.location || '—'}</div>
                  </td>
                  <td>{job.visibility.toLowerCase()}</td>
                  <td className="small">
                    {job.featured ? 'featured ' : ''}
                    {job.verified ? 'verified' : ''}
                    {!job.featured && !job.verified ? '—' : ''}
                  </td>
                  <td className="small muted">{new Date(job.capturedAt).toLocaleDateString('en-IN')}</td>
                  <td>
                    <AdminJobActions jobId={job.id} featured={job.featured} verified={job.verified} />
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
