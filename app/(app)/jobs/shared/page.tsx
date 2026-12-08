import { AccessRequestActions, RevokeShareButton, SaveSharedJobButton } from '@/components/JobSharing'
import { Empty, PageHead } from '@/components/ui'
import { getPrisma } from '@/lib/db'
import { listAccessRequests, listSharedByUser, listSharedWithUser } from '@/lib/jobs/sharing'
import { requirePageUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export default async function SharedJobsPage() {
  const user = await requirePageUser()
  const db = await getPrisma()
  const [received, sent, requests] = await Promise.all([
    listSharedWithUser(db, user.id),
    listSharedByUser(db, user.id),
    listAccessRequests(db, user.id),
  ])
  const pending = requests.filter((request) => request.status === 'PENDING')

  return (
    <>
      <PageHead
        kicker="Shared"
        title="Shared jobs"
        sub="Jobs someone shared with you, jobs you shared, and access requests waiting for your decision."
      />

      <div className="stack">
        <section className="panel">
          <div className="panel-head">
            <h2>Shared with me</h2>
            <span className="hint">{received.length} job{received.length === 1 ? '' : 's'}</span>
          </div>
          {received.length === 0 ? (
            <Empty title="Nothing shared with you yet.">
              When a teammate shares a role, it appears here and you can save your own copy.
            </Empty>
          ) : (
            <ul className="list">
              {received.map((job) => (
                <li key={job.jobId}>
                  <div className="what">
                    <strong>{job.title}</strong>
                    <span>
                      {job.company} · {job.location || 'location not set'} · shared by {job.ownerName}
                    </span>
                    {job.note ? <span className="muted small">“{job.note}”</span> : null}
                    {job.externalUrl ? (
                      <a href={job.externalUrl} target="_blank" rel="noreferrer noopener" className="small">
                        Open posting ↗
                      </a>
                    ) : null}
                  </div>
                  <SaveSharedJobButton jobId={job.jobId} saved={Boolean(job.savedId)} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Requests to review</h2>
            <span className="hint">{pending.length} waiting</span>
          </div>
          {pending.length === 0 ? (
            <Empty title="No pending requests.">Requests to view one of your jobs land here.</Empty>
          ) : (
            <ul className="list">
              {pending.map((request) => (
                <li key={request.id}>
                  <div className="what">
                    <strong>{request.job.title}</strong>
                    <span>
                      {request.job.company} · requested by {request.requester.name}
                      {request.requester.email ? ` (${request.requester.email})` : ''}
                    </span>
                    {request.message ? <span className="muted small">“{request.message}”</span> : null}
                  </div>
                  <AccessRequestActions requestId={request.id} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Shared by me</h2>
            <span className="hint">{sent.length} grant{sent.length === 1 ? '' : 's'}</span>
          </div>
          {sent.length === 0 ? (
            <Empty title="You have not shared a job yet.">
              Open one of your jobs and share it with a teammate by email.
            </Empty>
          ) : (
            <ul className="list">
              {sent.map((share) => (
                <li key={share.id}>
                  <div className="what">
                    <strong>{share.job.title}</strong>
                    <span>
                      {share.job.company} · {share.grantee.name}
                      {share.grantee.email ? ` (${share.grantee.email})` : ''} ·{' '}
                      <span data-tone={share.status === 'ACTIVE' ? 'go' : undefined}>{share.status.toLowerCase()}</span>
                    </span>
                  </div>
                  {share.status === 'ACTIVE' ? (
                    <RevokeShareButton jobId={share.job.id} granteeId={share.grantee.id} />
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  )
}
