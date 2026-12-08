import Link from 'next/link'
import { Empty, PageHead, RoleChip, ScoreBadge } from '@/components/ui'
import { getPrisma } from '@/lib/db'
import { bestScore } from '@/lib/match'
import { relativeDays } from '@/lib/format'
import { requirePageUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export default async function MatchesPage() {
  const user = await requirePageUser()
  const db = await getPrisma()
  const jobs = await db.jobPosting.findMany({
    where: { userId: user.id },
    include: { scores: true, application: true },
  })

  const ranked = jobs
    .map((job) => ({ job, best: bestScore(job.scores) }))
    .sort((a, b) => (b.best?.score ?? 0) - (a.best?.score ?? 0))
    .slice(0, 100)

  return (
    <>
      <PageHead
        kicker={`${ranked.length} ranked`}
        title="Job matches"
        sub="Your captured roles ordered by the best score across active searches. Scores update when you change your profile or re-activate a resume."
      />

      {ranked.length === 0 ? (
        <Empty title="No matches yet.">Capture a job and it will be ranked against your searches.</Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Role</th>
                <th>Family</th>
                <th className="num">Best score</th>
                <th>Posted</th>
                <th>Application</th>
              </tr>
            </thead>
            <tbody>
              {ranked.map(({ job, best }) => (
                <tr key={job.id}>
                  <td>
                    <div className="role-cell">
                      <Link href={`/jobs/${job.id}`}>{job.title}</Link>
                      <span className="meta">{job.company} · {job.location || '—'}</span>
                    </div>
                  </td>
                  <td>
                    <RoleChip family={job.roleFamily} />
                  </td>
                  <td className="num">
                    <ScoreBadge score={best?.score ?? 0} />
                  </td>
                  <td className="small muted">{relativeDays(job.postedAt)}</td>
                  <td className="small muted">{job.application ? job.application.status.toLowerCase() : 'not tracked'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
