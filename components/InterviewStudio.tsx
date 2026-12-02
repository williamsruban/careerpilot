'use client'

import { useRouter } from 'next/navigation'
import { useMemo, useState } from 'react'

export interface InterviewPackView {
  id: string
  roleFamily: string | null
  jobTitle: string | null
  company: string | null
  createdAt: string
  questions: { id: string; category: string; question: string; hint: string }[]
}

const CATEGORY_LABEL: Record<string, string> = {
  behavioral: 'Behavioural',
  technical: 'Technical',
  role: 'This role',
  logistics: 'Logistics',
}

export function InterviewStudio({
  jobs,
  packs,
  used,
  limit,
  plan,
  defaultJobId,
}: {
  jobs: { id: string; title: string; company: string }[]
  packs: InterviewPackView[]
  used: number
  limit: number
  plan: string
  defaultJobId?: string
}) {
  const router = useRouter()
  const [jobId, setJobId] = useState(defaultJobId ?? '')
  const [roleFamily, setRoleFamily] = useState('FULLSTACK')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fresh, setFresh] = useState<InterviewPackView | null>(null)
  const [openId, setOpenId] = useState<string | null>(defaultJobId ? null : packs[0]?.id ?? null)

  const atLimit = used >= limit
  const active = useMemo(
    () => (fresh ? [fresh, ...packs] : packs),
    [fresh, packs],
  )

  async function generate(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setFresh(null)

    try {
      const response = await fetch('/api/interview', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(jobId ? { jobId } : { roleFamily }),
      })
      const data = (await response.json().catch(() => ({}))) as {
        error?: string
        id?: string
        questions?: InterviewPackView['questions']
      }
      if (!response.ok || !data.id) {
        setError(data.error ?? 'Could not build a pack.')
        return
      }

      const chosen = jobs.find((job) => job.id === jobId)
      setFresh({
        id: data.id,
        roleFamily: jobId ? null : roleFamily,
        jobTitle: chosen?.title ?? null,
        company: chosen?.company ?? null,
        createdAt: new Date().toISOString(),
        questions: data.questions ?? [],
      })
      setOpenId(data.id)
      router.refresh()
    } catch {
      setError('Could not reach the app. Is the server running?')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <section className="panel">
        <div className="panel-head">
          <h2>Build a pack</h2>
          <span className="hint">
            {used} of {limit} on {plan} this month
          </span>
        </div>

        <p className="small muted">
          Questions are chosen from a fixed bank by role family, then salted with the job’s own
          vocabulary and the answers in your vault. No answer is written for you.
        </p>

        {atLimit ? (
          <p className="note warn">
            You have used all {limit} interview packs on {plan} this month. Pro keeps 50.
          </p>
        ) : null}

        <form onSubmit={generate} noValidate>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="interview-job">From a captured job</label>
              <select
                id="interview-job"
                value={jobId}
                onChange={(event) => setJobId(event.target.value)}
                disabled={atLimit}
              >
                <option value="">No job — choose a role family below</option>
                {jobs.map((job) => (
                  <option key={job.id} value={job.id}>
                    {job.title} · {job.company}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="interview-family">Or a role family</label>
              <select
                id="interview-family"
                value={roleFamily}
                onChange={(event) => setRoleFamily(event.target.value)}
                disabled={atLimit || Boolean(jobId)}
              >
                <option value="FULLSTACK">Full stack</option>
                <option value="JAVA">Java / Spring</option>
                <option value="LARAVEL">Laravel / PHP</option>
              </select>
            </div>
          </div>

          {error ? (
            <p className="error" role="alert" style={{ marginTop: '0.75rem' }}>
              {error}
            </p>
          ) : null}

          <div className="form-actions">
            <button type="submit" className="btn accent" disabled={busy || atLimit}>
              {busy ? 'Building…' : 'Build interview pack'}
            </button>
          </div>
        </form>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Your packs</h2>
          <span className="hint">{active.length} saved</span>
        </div>

        {active.length === 0 ? (
          <p className="muted small">No packs yet. Build one above.</p>
        ) : (
          <ul className="list">
            {active.map((pack) => (
              <li key={pack.id}>
                <div className="what">
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => setOpenId(openId === pack.id ? null : pack.id)}
                    aria-expanded={openId === pack.id}
                  >
                    <strong>
                      {pack.jobTitle ? `${pack.jobTitle} · ${pack.company ?? ''}` : `${pack.roleFamily} practice`}
                    </strong>
                  </button>
                  <span>
                    {pack.questions.length} questions · {new Date(pack.createdAt).toLocaleDateString('en-IN')}
                  </span>

                  {openId === pack.id ? (
                    <ol className="question-list">
                      {pack.questions.map((question) => (
                        <li key={question.id}>
                          <span className="question-category">
                            {CATEGORY_LABEL[question.category] ?? question.category}
                          </span>
                          <p className="question-text">{question.question}</p>
                          <p className="question-hint">{question.hint}</p>
                        </li>
                      ))}
                    </ol>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
