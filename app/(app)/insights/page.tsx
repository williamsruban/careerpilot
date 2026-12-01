import { PageHead } from '@/components/ui'
import { getPrisma } from '@/lib/db'
import { requirePageUser } from '@/lib/tenancy'
import { RESPONDED_STAGES, type Stage } from '@/lib/reminders'

export const dynamic = 'force-dynamic'

const WEEK_MS = 7 * 86_400_000

export default async function InsightsPage() {
  const user = await requirePageUser()
  const db = await getPrisma()
  const now = new Date()

  const applications = await db.application.findMany({ where: { userId: user.id }, include: { job: true } })
  const scores = await db.matchScore.findMany({ where: { userId: user.id }, include: { job: true } })

  // Applications per week, last 8 weeks.
  const weeks = Array.from({ length: 8 }, (_, index) => {
    const end = new Date(now.getTime() - index * WEEK_MS)
    const start = new Date(end.getTime() - WEEK_MS)
    const count = applications.filter((app) => {
      const at = app.appliedAt ?? app.createdAt
      return at >= start && at < end
    }).length
    const label = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(start)
    return { count, label }
  }).reverse()

  const maxWeek = Math.max(1, ...weeks.map((week) => week.count))

  // Reply rate by family.
  const families = ['FULLSTACK', 'JAVA', 'LARAVEL'] as const
  const byFamily = families.map((family) => {
    const relevant = applications.filter((app) => app.job.roleFamily === family)
    const applied = relevant.filter((app) => app.appliedAt || app.status === 'APPLIED')
    const responded = relevant.filter((app) => RESPONDED_STAGES.includes(app.status as Stage))
    return {
      family,
      label: family === 'FULLSTACK' ? 'Full stack' : family === 'JAVA' ? 'Java' : 'Laravel',
      tracked: relevant.length,
      applied: applied.length,
      responded: responded.length,
      rate: applied.length === 0 ? null : Math.round((responded.length / applied.length) * 100),
    }
  })

  // Score distribution in five bands.
  const buckets = [
    { label: '0–34', min: 0, max: 34 },
    { label: '35–54', min: 35, max: 54 },
    { label: '55–74', min: 55, max: 74 },
    { label: '75–89', min: 75, max: 89 },
    { label: '90+', min: 90, max: 100 },
  ].map((bucket) => ({
    ...bucket,
    count: scores.filter((score) => score.score >= bucket.min && score.score <= bucket.max).length,
  }))
  const maxBucket = Math.max(1, ...buckets.map((bucket) => bucket.count))

  const median = (() => {
    if (scores.length === 0) return null
    const sorted = scores.map((score) => score.score).sort((a, b) => a - b)
    return sorted[Math.floor(sorted.length / 2)]
  })()

  return (
    <>
      <PageHead
        kicker="Eight weeks of evidence"
        title="Insights"
        sub="Small numbers, but they are your numbers. Use them to decide which family deserves the next hour, not to feel good."
      />

      <div className="stack">
        <div className="grid-2">
          <section className="panel">
            <div className="panel-head">
              <h2>Applications per week</h2>
              <span className="hint">counted from the date you applied</span>
            </div>
            <div className="bars">
              {weeks.map((week) => (
                <div className="bar" key={week.label} title={`${week.count} applications`}>
                  <i style={{ height: `${(week.count / maxWeek) * 100}%` }} />
                  <span>{week.label}</span>
                </div>
              ))}
            </div>
            <p className="small muted" style={{ marginTop: '0.6rem' }}>
              {applications.length === 0
                ? 'Nothing tracked yet.'
                : `${weeks.reduce((sum, week) => sum + week.count, 0)} applications in the last eight weeks.`}
            </p>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2>Score spread</h2>
              <span className="hint">median {median ?? '—'}</span>
            </div>
            <div className="bars">
              {buckets.map((bucket) => (
                <div className="bar" key={bucket.label} title={`${bucket.count} scores`}>
                  <i style={{ height: `${(bucket.count / maxBucket) * 100}%`, background: 'var(--accent)' }} />
                  <span>{bucket.label}</span>
                </div>
              ))}
            </div>
            <p className="small muted" style={{ marginTop: '0.6rem' }}>
              {scores.length} scores across {new Set(scores.map((score) => score.jobId)).size} roles.
            </p>
          </section>
        </div>

        <section className="panel">
          <div className="panel-head">
            <h2>By family</h2>
            <span className="hint">where replies come from</span>
          </div>
          <div className="table-wrap" style={{ border: 0 }}>
            <table>
              <thead>
                <tr>
                  <th>Family</th>
                  <th className="num">Tracked</th>
                  <th className="num">Applied</th>
                  <th className="num">Replied</th>
                  <th className="num">Reply rate</th>
                </tr>
              </thead>
              <tbody>
                {byFamily.map((family) => (
                  <tr key={family.family}>
                    <td>{family.label}</td>
                    <td className="num">{family.tracked}</td>
                    <td className="num">{family.applied}</td>
                    <td className="num">{family.responded}</td>
                    <td className="num">{family.rate === null ? '—' : `${family.rate}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  )
}
