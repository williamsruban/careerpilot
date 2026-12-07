import { ExtensionTokens } from '@/components/ExtensionTokens'
import { SettingsActions } from '@/components/SettingsActions'
import { PageHead } from '@/components/ui'
import { activePlan } from '@/lib/billing/usage'
import { getPrisma } from '@/lib/db'
import { listExtensionTokens } from '@/lib/extension-tokens'
import { requirePageUser } from '@/lib/tenancy'
import { embeddingStatus } from '@/lib/embeddings'
import { getEnv } from '@/lib/env'
import Link from 'next/link'
import pkg from '@/package.json'

export const dynamic = 'force-dynamic'

export default async function SettingsPage() {
  const user = await requirePageUser()
  const db = await getPrisma()
  const env = getEnv()
  const embeddings = embeddingStatus()

  const [jobs, applications, scores, events] = await Promise.all([
    db.jobPosting.count({ where: { userId: user.id } }),
    db.application.count({ where: { userId: user.id } }),
    db.matchScore.count({ where: { userId: user.id } }),
    db.eventLog.count({ where: { userId: user.id } }),
  ])

  const [plan, subscription] = await Promise.all([
    activePlan(db, user.id),
    db.subscription.findFirst({
      where: { userId: user.id, status: 'ACTIVE' },
      orderBy: { createdAt: 'desc' },
      select: { currentPeriodEnd: true },
    }),
  ])

  const tokens = await listExtensionTokens(db, user.id)

  return (
    <>
      <PageHead
        kicker={`v${pkg.version}`}
        title="Settings"
        sub="What this instance is running on, and the two buttons that matter: take your data, or destroy it."
      />

      <div className="stack">
        <section className="panel">
          <div className="panel-head">
            <h2>This instance</h2>
          </div>
          <ul className="list">
            <li>
              <div className="what">
                <strong>Database</strong>
                <span>{env.DB_DRIVER === 'libsql' ? 'libSQL (Turso)' : 'SQLite file'}</span>
              </div>
              <span className="chip">{env.DB_DRIVER}</span>
            </li>
            <li>
              <div className="what">
                <strong>Matcher</strong>
                <span>
                  {embeddings.state === 'ready'
                    ? 'Deterministic scoring blended with local embeddings at 30%.'
                    : embeddings.state === 'unavailable'
                      ? `Deterministic scoring. Embeddings off: ${embeddings.reason || 'not enabled'}.`
                      : 'Deterministic scoring. Embeddings load on the first scored job.'}
                </span>
              </div>
              <span className="chip" data-tone={embeddings.state === 'ready' ? 'go' : 'quiet'}>
                {embeddings.state}
              </span>
            </li>
            <li>
              <div className="what">
                <strong>Node</strong>
                <span>{process.version}</span>
              </div>
              <span className="chip">{process.platform}</span>
            </li>
          </ul>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>In the database</h2>
          </div>
          <div className="stats">
            <div className="stat">
              <div className="k">Jobs</div>
              <div className="v">{jobs}</div>
            </div>
            <div className="stat">
              <div className="k">Applications</div>
              <div className="v">{applications}</div>
            </div>
            <div className="stat">
              <div className="k">Scores</div>
              <div className="v">{scores}</div>
            </div>
            <div className="stat">
              <div className="k">Events</div>
              <div className="v">{events}</div>
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Plan</h2>
            <span className="chip" data-tone={plan === 'PRO' ? 'go' : 'quiet'}>
              {plan}
            </span>
          </div>
          <p className="muted">
            {plan === 'PRO'
              ? `Pro is active${subscription?.currentPeriodEnd ? ` through ${subscription.currentPeriodEnd.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}` : ''}.`
              : 'You are on Free. Limits apply per day and per month.'}
          </p>
          <div className="actions" style={{ marginTop: '0.75rem' }}>
            <Link href="/pricing" className="btn secondary">
              {plan === 'PRO' ? 'Extend or change plan' : 'See plans'}
            </Link>
          </div>
        </section>

        <ExtensionTokens initial={tokens} />

        <SettingsActions />
      </div>
    </>
  )
}
