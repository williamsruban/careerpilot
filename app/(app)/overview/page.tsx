import Link from 'next/link'
import { Funnel } from '@/components/Funnel'
import { TodayKicker } from '@/components/TodayKicker'
import { Empty, PageHead, ScoreBadge, StatusChip } from '@/components/ui'
import { syncAlerts } from '@/lib/alerts'
import { entitlementsForUser } from '@/lib/billing/usage'
import { getPrisma } from '@/lib/db'
import { requirePageUser } from '@/lib/tenancy'
import { APP_TIME_ZONE, inDays, relativeDays, todayLabel } from '@/lib/format'
import { bestScore } from '@/lib/match'
import { FOLLOW_UP_TEXT, RESPONDED_STAGES, type Stage } from '@/lib/reminders'

export const dynamic = 'force-dynamic'

export default async function OverviewPage() {
  const user = await requirePageUser()
  const db = await getPrisma()
  const now = new Date()

  // The overview is the landing page, so it is the natural place to refresh the
  // alert list. Other pages only read the unread count for the rail.
  const { entitlements } = await entitlementsForUser(db, user.id, now)
  await syncAlerts(db, user.id, entitlements, now)

  const [applications, openJobs] = await Promise.all([
    db.application.findMany({ where: { userId: user.id }, include: { job: true }, orderBy: { nextActionAt: 'asc' } }),
    db.jobPosting.findMany({
      where: { userId: user.id, application: null },
      include: { scores: true },
      orderBy: { capturedAt: 'desc' },
      take: 60,
    }),
  ])

  const counts = applications.reduce<Record<string, number>>((acc, app) => {
    acc[app.status] = (acc[app.status] ?? 0) + 1
    return acc
  }, {})

  const weekAgo = new Date(now.getTime() - 7 * 86_400_000)
  const appliedThisWeek = applications.filter((a) => a.appliedAt && a.appliedAt >= weekAgo).length
  const applied = applications.filter((a) => a.appliedAt || a.status === 'APPLIED').length
  const responded = applications.filter((a) => RESPONDED_STAGES.includes(a.status as Stage)).length
  const responseRate = applied === 0 ? 0 : Math.round((responded / applied) * 100)

  const due = applications.filter((a) => a.nextActionAt && a.nextActionAt <= now)

  const ranked = openJobs
    .map((job) => ({ job, best: bestScore(job.scores) }))
    .filter((row) => row.best)
    .sort((a, b) => (b.best?.score ?? 0) - (a.best?.score ?? 0))
    .slice(0, 6)

  const strongest = ranked[0]?.best?.score ?? 0

  const today = todayLabel(now)

  return (
    <>
      <PageHead
        kicker={<TodayKicker initial={today} timeZone={APP_TIME_ZONE} />}
        title="What needs you today"
        sub="Only three things: the applications that have gone quiet, the roles worth preparing, and the ones to close out."
      >
        <Link href="/jobs" className="btn secondary">
          Add a role
        </Link>
      </PageHead>

      <div className="stack">
        <Funnel counts={counts} />

        <div className="stats">
          <div className="stat">
            <div className="k">Due now</div>
            <div className="v">{due.length}</div>
            <div className="d">{due.length === 1 ? 'one follow-up' : 'follow-ups waiting'}</div>
          </div>
          <div className="stat">
            <div className="k">Applied this week</div>
            <div className="v">{appliedThisWeek}</div>
            <div className="d">{applied} applications in the log</div>
          </div>
          <div className="stat">
            <div className="k">Reply rate</div>
            <div className="v">{responseRate}%</div>
            <div className="d">{responded} of {applied} heard back</div>
          </div>
          <div className="stat">
            <div className="k">Best open score</div>
            <div className="v">{strongest || '—'}</div>
            <div className="d">{ranked.length} unapplied roles scored</div>
          </div>
        </div>

        <div className="grid-2">
          <section className="panel">
            <div className="panel-head">
              <h2>Gone quiet</h2>
              <span className="hint">most overdue first</span>
            </div>

            {due.length === 0 ? (
              <Empty title="Nothing is overdue.">
                Every application has a next step in the future. Add a role when you are ready.
              </Empty>
            ) : (
              <ul className="list">
                {due.slice(0, 6).map((app) => (
                  <li key={app.id}>
                    <div className="what">
                      <strong>
                        <Link href={`/jobs/${app.jobId}`}>{app.job.title}</Link>
                      </strong>
                      <span>
                        {app.job.company} · {FOLLOW_UP_TEXT[app.status as Stage]}
                      </span>
                    </div>
                    <div className="right" style={{ display: 'grid', gap: '0.3rem', justifyItems: 'end' }}>
                      <StatusChip status={app.status} />
                      <span className="small muted">{inDays(app.nextActionAt, now)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2>Worth preparing</h2>
              <span className="hint">unapplied, by score</span>
            </div>

            {ranked.length === 0 ? (
              <Empty title="No scored roles yet.">
                <Link href="/jobs">Capture a job</Link> and the matcher will rank it against your three searches.
              </Empty>
            ) : (
              <ul className="list">
                {ranked.map(({ job, best }) => (
                  <li key={job.id}>
                    <div className="what">
                      <strong>
                        <Link href={`/jobs/${job.id}`}>{job.title}</Link>
                      </strong>
                      <span>
                        {job.company || 'company not captured'} · {job.location} · {relativeDays(job.postedAt)} ·{' '}
                        <a href={job.externalUrl} target="_blank" rel="noreferrer noopener">
                          posting ↗
                        </a>
                      </span>
                    </div>
                    <ScoreBadge score={best?.score ?? 0} showBand={false} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </>
  )
}
