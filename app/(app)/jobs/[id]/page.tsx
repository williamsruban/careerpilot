import Link from 'next/link'
import { notFound } from 'next/navigation'
import { JobActions } from '@/components/JobActions'
import { JobSharePanel } from '@/components/JobSharePanel'
import { TailorPanel } from '@/components/TailorPanel'
import { RoleChip, ScoreBadge, StatusChip } from '@/components/ui'
import { entitlementsForUser, getUsage } from '@/lib/billing/usage'
import { getPrisma } from '@/lib/db'
import { requirePageUser } from '@/lib/tenancy'
import { relativeDays, shortDate } from '@/lib/format'
import { listAccessRequests, listSharedByUser } from '@/lib/jobs/sharing'
import { bestScore, scoreJob } from '@/lib/match'
import { type RoleFamily } from '@/lib/normalize'

export const dynamic = 'force-dynamic'

export default async function JobDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const user = await requirePageUser()
  const db = await getPrisma()

  const job = await db.jobPosting.findFirst({
    where: { id, userId: user.id },
    include: { scores: { include: { searchProfile: true } }, application: true },
  })

  if (!job) notFound()

  const [{ plan }, tailoringUsage, resumes, shareRows, requestRows] = await Promise.all([
    entitlementsForUser(db, user.id),
    getUsage(db, user.id, 'resume_tailoring'),
    db.resumeVariant.findMany({
      where: { userId: user.id },
      select: { id: true, name: true, isDefault: true },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    }),
    listSharedByUser(db, user.id),
    listAccessRequests(db, user.id),
  ])

  const shares = shareRows
    .filter((share) => share.job.id === job.id)
    .map((share) => ({
      id: share.id,
      grantee: share.grantee,
      status: share.status,
      note: share.note,
    }))
  const requests = requestRows
    .filter((request) => request.job.id === job.id)
    .map((request) => ({
      id: request.id,
      requester: request.requester,
      message: request.message,
      status: request.status,
    }))

  const best = bestScore(job.scores)
  const reasons = best ? (JSON.parse(best.reasonsJson || '[]') as string[]) : []

  const breakdown = best?.searchProfile
    ? scoreJob(
        {
          title: job.title,
          description: job.descriptionMd,
          location: job.location,
          workMode: job.workMode,
          roleFamily: job.roleFamily as RoleFamily | null,
          postedAt: job.postedAt,
        },
        {
          roleFamily: best.searchProfile.roleFamily as RoleFamily,
          keywords: JSON.parse(best.searchProfile.keywordsJson || '[]') as string[],
          locations: JSON.parse(best.searchProfile.locationsJson || '[]') as string[],
        },
      ).breakdown
    : null

  return (
    <>
      <p className="small" style={{ marginBottom: '0.6rem' }}>
        <Link href="/jobs">← All jobs</Link>
      </p>

      <header className="page-head" style={{ alignItems: 'flex-start' }}>
        <div>
          <div className="job-title">{job.title}</div>
          <div className="job-meta">
            {job.company || 'company not captured'} · {job.location || 'location not given'} · {job.workMode.toLowerCase()} · posted{' '}
            {relativeDays(job.postedAt)}
          </div>
          <div className="actions" style={{ marginTop: '0.6rem' }}>
            <RoleChip family={job.roleFamily} />
            {job.application ? <StatusChip status={job.application.status} /> : <span className="chip">not tracked</span>}
            <a className="chip" href={job.externalUrl} target="_blank" rel="noreferrer noopener">
              Open the posting
            </a>
          </div>
        </div>
        <div className="right">
          <ScoreBadge score={best?.score ?? 0} />
          <div className="small muted" style={{ marginTop: '0.2rem' }}>
            {best?.scorer === 'HYBRID' ? 'deterministic + embeddings' : 'deterministic'}
          </div>
        </div>
      </header>

      <div className="grid-2">
        <div className="stack">
          <section className="panel">
            <div className="panel-head">
              <h2>Why this scored {best?.score ?? 0}</h2>
              <span className="hint">{best?.searchProfile?.name ?? 'no saved search'}</span>
            </div>

            {reasons.length === 0 ? (
              <p className="muted small">This job has not been scored yet.</p>
            ) : (
              <ul className="reasons">
                {reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            )}

            {breakdown ? (
              <div className="breakdown">
                <div>
                  <span>Role</span>
                  <b>{breakdown.role}/40</b>
                </div>
                <div>
                  <span>Keywords</span>
                  <b>{breakdown.skills}/30</b>
                </div>
                <div>
                  <span>Location</span>
                  <b>{breakdown.location}/20</b>
                </div>
                <div>
                  <span>Recency</span>
                  <b>{breakdown.recency}/10</b>
                </div>
              </div>
            ) : null}
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2>Apply</h2>
              <span className="hint">you press submit, always</span>
            </div>
            <JobActions
              jobId={job.id}
              applicationId={job.application?.id ?? null}
              status={job.application?.status ?? null}
              letter={job.application?.coverLetterMd ?? null}
            />
          </section>

          <JobSharePanel
            jobId={job.id}
            visibility={job.visibility}
            moderationStatus={job.moderationStatus}
            shares={shares}
            requests={requests}
          />

          <section className="panel">
            <div className="panel-head">
              <h2>Tailor a resume</h2>
              <span className="hint">
                {tailoringUsage.used}/{tailoringUsage.limit} this month · {plan}
              </span>
            </div>
            <TailorPanel
              jobId={job.id}
              resumes={resumes}
              used={tailoringUsage.used}
              limit={tailoringUsage.limit}
              plan={plan}
            />
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2>The posting</h2>
              <span className="hint">captured {shortDate(job.capturedAt)}</span>
            </div>
            {job.descriptionMd ? (
              <div className="prose">
                {job.descriptionMd.split(/\n{2,}/).map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>
            ) : (
              <p className="muted small">
                No description was captured. Open the posting or paste the text from the Jobs page.
              </p>
            )}
          </section>
        </div>

        <aside className="stack">
          <section className="panel">
            <div className="panel-head">
              <h3>Every score</h3>
            </div>
            <ul className="list">
              {job.scores.map((score) => (
                <li key={score.id}>
                  <div className="what">
                    <strong>{score.searchProfile?.name ?? 'unassigned'}</strong>
                    <span>{score.scorer === 'HYBRID' ? 'with embeddings' : 'deterministic'}</span>
                  </div>
                  <ScoreBadge score={score.score} showBand={false} />
                </li>
              ))}
            </ul>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h3>Application</h3>
            </div>
            {job.application ? (
              <ul className="list">
                <li>
                  <div className="what">
                    <strong>Status</strong>
                    <span>moved {relativeDays(job.application.updatedAt)}</span>
                  </div>
                  <StatusChip status={job.application.status} />
                </li>
                <li>
                  <div className="what">
                    <strong>Applied</strong>
                    <span>{job.application.appliedAt ? shortDate(job.application.appliedAt) : 'not yet'}</span>
                  </div>
                </li>
                <li>
                  <div className="what">
                    <strong>Next action</strong>
                    <span>{job.application.nextActionAt ? shortDate(job.application.nextActionAt) : 'none set'}</span>
                  </div>
                </li>
              </ul>
            ) : (
              <p className="muted small">Not tracked yet. Start preparing above and it joins your pipeline.</p>
            )}
          </section>

          <section className="panel">
            <div className="panel-head">
              <h3>Source</h3>
            </div>
            <p className="small muted" style={{ marginBottom: '0.4rem' }}>
              {job.source}
            </p>
            <p className="small" style={{ wordBreak: 'break-all' }}>
              <a href={job.externalUrl} target="_blank" rel="noreferrer noopener">
                {job.externalUrl}
              </a>
            </p>
          </section>
        </aside>
      </div>
    </>
  )
}
