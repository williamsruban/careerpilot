import Link from 'next/link'
import { JobCapture } from '@/components/JobCapture'
import { LinkedInSearches } from '@/components/LinkedInSearches'
import { RescoreButton } from '@/components/RescoreButton'
import { Empty, PageHead, RoleChip, ScoreBadge, StatusChip } from '@/components/ui'
import { getPrisma } from '@/lib/db'
import { requirePageUser } from '@/lib/tenancy'
import { relativeDays } from '@/lib/format'
import { bestScore } from '@/lib/match'
import { normalizeLocation } from '@/lib/normalize'

export const dynamic = 'force-dynamic'

type Params = { role?: string; city?: string; min?: string; q?: string; status?: string }

export default async function JobsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams
  const user = await requirePageUser()
  const db = await getPrisma()

  const jobs = await db.jobPosting.findMany({
    where: { userId: user.id },
    include: { scores: true, application: true },
    orderBy: { capturedAt: 'desc' },
  })

  const role = (params.role ?? '').toUpperCase()
  const city = (params.city ?? '').toLowerCase()
  const min = Number(params.min ?? '0') || 0
  const q = (params.q ?? '').toLowerCase().trim()
  const status = params.status ?? 'all'

  const filtered = jobs
    .map((job) => ({ job, best: bestScore(job.scores) }))
    .filter(({ job, best }) => {
      if (role && job.roleFamily !== role) return false
      if (city) {
        const loc = normalizeLocation(job.location)
        const isRemote = job.workMode === 'REMOTE' || loc.target === 'remote'
        if (city === 'remote' && !isRemote) return false
        if (city !== 'remote' && loc.target !== city) return false
      }
      if (min && (best?.score ?? 0) < min) return false
      if (q && !`${job.title} ${job.company} ${job.location}`.toLowerCase().includes(q)) return false
      if (status === 'open' && job.application) return false
      if (status === 'tracked' && !job.application) return false
      return true
    })
    .sort((a, b) => (b.best?.score ?? 0) - (a.best?.score ?? 0) || b.job.capturedAt.getTime() - a.job.capturedAt.getTime())

  return (
    <>
      <PageHead
        kicker={`${filtered.length} of ${jobs.length} roles`}
        title="My jobs"
        sub="Capture once, then let the matcher rank it against your three searches. Nothing here is scraped."
      >
        <RescoreButton />
      </PageHead>

      <div className="stack">
        <section className="panel">
          <div className="panel-head">
            <h2>Add a role</h2>
            <span className="hint">one link, or paste the text</span>
          </div>
          <JobCapture />
        </section>

        <LinkedInSearches />

        <form method="get" className="panel" style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'end' }}>
          <div className="field" style={{ flex: '2 1 12rem' }}>
            <label htmlFor="q">Search</label>
            <input id="q" name="q" type="text" defaultValue={params.q ?? ''} placeholder="company or title" />
          </div>
          <div className="field" style={{ flex: '1 1 8rem' }}>
            <label htmlFor="role">Family</label>
            <select id="role" name="role" defaultValue={params.role ?? ''}>
              <option value="">All</option>
              <option value="FULLSTACK">Full stack</option>
              <option value="JAVA">Java</option>
              <option value="LARAVEL">Laravel</option>
            </select>
          </div>
          <div className="field" style={{ flex: '1 1 8rem' }}>
            <label htmlFor="city">City</label>
            <select id="city" name="city" defaultValue={params.city ?? ''}>
              <option value="">Anywhere</option>
              <option value="chennai">Chennai</option>
              <option value="bangalore">Bangalore</option>
              <option value="remote">Remote</option>
            </select>
          </div>
          <div className="field" style={{ flex: '1 1 7rem' }}>
            <label htmlFor="min">Min score</label>
            <select id="min" name="min" defaultValue={params.min ?? '0'}>
              <option value="0">Any</option>
              <option value="35">35+</option>
              <option value="55">55+</option>
              <option value="75">75+</option>
            </select>
          </div>
          <div className="field" style={{ flex: '1 1 8rem' }}>
            <label htmlFor="status">Status</label>
            <select id="status" name="status" defaultValue={params.status ?? 'all'}>
              <option value="all">All</option>
              <option value="open">Not tracked</option>
              <option value="tracked">Tracked</option>
            </select>
          </div>
          <div className="form-actions" style={{ marginTop: 0 }}>
            <button type="submit" className="btn">
              Apply filters
            </button>
            <Link href="/jobs" className="btn ghost small">
              Reset
            </Link>
          </div>
        </form>

        {filtered.length === 0 ? (
          <Empty title="Nothing matches those filters.">
            Widen the score or clear the city. If the list is empty entirely, capture a job above.
          </Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Family</th>
                  <th>Location</th>
                  <th className="num">Score</th>
                  <th>Posted</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(({ job, best }) => (
                  <tr key={job.id}>
                    <td>
                      <div className="role-cell">
                        <Link href={`/jobs/${job.id}`}>{job.title}</Link>
                        <span className="meta">
                          {job.company || 'company not captured'} ·{' '}
                          <a href={job.externalUrl} target="_blank" rel="noreferrer noopener">
                            {job.source} ↗
                          </a>
                        </span>
                      </div>
                    </td>
                    <td>
                      <RoleChip family={job.roleFamily} />
                    </td>
                    <td>
                      <div style={{ display: 'grid', gap: '0.15rem' }}>
                        <span>{job.location || '—'}</span>
                        <span className="small muted">{job.workMode.toLowerCase()}</span>
                      </div>
                    </td>
                    <td className="num">
                      <ScoreBadge score={best?.score ?? 0} />
                      <div className="score-bar" aria-hidden="true">
                        <span style={{ width: `${best?.score ?? 0}%` }} />
                      </div>
                    </td>
                    <td className="small muted">{relativeDays(job.postedAt)}</td>
                    <td>{job.application ? <StatusChip status={job.application.status} /> : <span className="small muted">not tracked</span>}</td>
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
