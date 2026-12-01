import { PipelineBoard, type Ticket } from '@/components/PipelineBoard'
import { Empty, PageHead } from '@/components/ui'
import { getPrisma } from '@/lib/db'
import { requirePageUser } from '@/lib/tenancy'
import { isOverdue } from '@/lib/reminders'

export const dynamic = 'force-dynamic'

const OPEN_STAGES = ['PREPARING', 'READY', 'APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER'] as const

export default async function PipelinePage() {
  const user = await requirePageUser()
  const db = await getPrisma()
  const now = new Date()

  const applications = await db.application.findMany({
    where: { userId: user.id },
    include: { job: true },
    orderBy: [{ nextActionAt: 'asc' }, { updatedAt: 'desc' }],
  })

  const toTicket = (app: (typeof applications)[number]): Ticket => ({
    id: app.id,
    jobId: app.jobId,
    title: app.job.title,
    company: app.job.company,
    status: app.status,
    nextActionAt: app.nextActionAt ? app.nextActionAt.toISOString() : null,
    overdue: isOverdue(app.nextActionAt, now),
  })

  const columns = OPEN_STAGES.map((stage) => ({
    stage,
    tickets: applications.filter((app) => app.status === stage).map(toTicket),
  }))

  const closed = applications.filter((app) => app.status === 'REJECTED' || app.status === 'WITHDRAWN')

  return (
    <>
      <PageHead
        kicker={`${applications.length} tracked`}
        title="Pipeline"
        sub="Moves are logged. Each stage schedules its own follow-up, so nothing rots in a column."
      />

      {applications.length === 0 ? (
        <Empty title="No applications yet.">
          Start from a job: open it, choose “Start preparing”, and it appears here.
        </Empty>
      ) : (
        <div className="stack">
          <PipelineBoard columns={columns} />

          {closed.length > 0 ? (
            <section className="panel">
              <div className="panel-head">
                <h3>Closed</h3>
                <span className="hint">{closed.length} done</span>
              </div>
              <ul className="list">
                {closed.map((app) => (
                  <li key={app.id}>
                    <div className="what">
                      <strong>{app.job.title}</strong>
                      <span>
                        {app.job.company} · {app.status.toLowerCase()}
                      </span>
                    </div>
                    <span className="small muted">{app.updatedAt.toISOString().slice(0, 10)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      )}
    </>
  )
}
