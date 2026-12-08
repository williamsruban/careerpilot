import { SaveSharedJobButton } from '@/components/JobSharing'
import { Empty, PageHead } from '@/components/ui'
import { getPrisma } from '@/lib/db'
import { requirePageUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export default async function DiscoverJobsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams
  const user = await requirePageUser()
  const db = await getPrisma()
  const query = (q ?? '').trim().slice(0, 100)

  const jobs = await db.jobPosting.findMany({
    where: {
      visibility: 'PUBLIC',
      moderationStatus: 'APPROVED',
      userId: { not: user.id },
      ...(query
        ? {
            OR: [
              { title: { contains: query } },
              { company: { contains: query } },
              { descriptionMd: { contains: query } },
            ],
          }
        : {}),
    },
    orderBy: [{ featured: 'desc' }, { verified: 'desc' }, { capturedAt: 'desc' }],
    take: 60,
    select: {
      id: true,
      title: true,
      company: true,
      location: true,
      workMode: true,
      externalUrl: true,
      featured: true,
      verified: true,
      origin: true,
      user: { select: { name: true } },
    },
  })

  return (
    <>
      <PageHead
        kicker="Discover"
        title="Public roles"
        sub="Approved public postings from the community and CareerPilot's own curated jobs."
      />

      <div className="stack">
        <form method="get" className="panel" style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'end' }}>
          <div className="field" style={{ flex: '1 1 18rem' }}>
            <label htmlFor="q">Search public jobs</label>
            <input id="q" name="q" type="text" defaultValue={q ?? ''} placeholder="title, company or keyword" />
          </div>
          <div className="form-actions" style={{ marginTop: 0 }}>
            <button type="submit" className="btn">Search</button>
          </div>
        </form>

        {jobs.length === 0 ? (
          <Empty title="No public jobs match.">Try a broader search, or check the Shared jobs page.</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Location</th>
                  <th>Posted by</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job.id}>
                    <td>
                      <div className="role-cell">
                        <strong>{job.title}</strong>
                        <span className="meta">
                          {job.company} ·{' '}
                          {job.externalUrl ? (
                            <a href={job.externalUrl} target="_blank" rel="noreferrer noopener">
                              open posting ↗
                            </a>
                          ) : (
                            'no link'
                          )}
                          {job.featured ? ' · featured' : ''}
                          {job.verified ? ' · verified' : ''}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span>{job.location || '—'}</span>
                      <div className="small muted">{job.workMode.toLowerCase()}</div>
                    </td>
                    <td className="small muted">{job.origin === 'ADMIN' ? 'CareerPilot' : job.user.name}</td>
                    <td>
                      <SaveSharedJobButton jobId={job.id} saved={false} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}
