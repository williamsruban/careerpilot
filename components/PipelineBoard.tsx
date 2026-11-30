'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { PIPELINE_STAGES, STAGE_LABEL, type Stage } from '@/lib/reminders'

export interface Ticket {
  id: string
  jobId: string
  title: string
  company: string
  status: string
  nextActionAt: string | null
  overdue: boolean
}

const TONE: Record<string, string> = {
  READY: 'active',
  APPLIED: 'quiet',
  SCREENING: 'go',
  INTERVIEW: 'go',
  OFFER: 'go',
  PREPARING: 'warm',
}

export function PipelineBoard({ columns }: { columns: { stage: string; tickets: Ticket[]; closed?: boolean }[] }) {
  const router = useRouter()
  const [busy, setBusy] = useState('')

  async function move(id: string, status: string) {
    setBusy(id)
    try {
      await fetch(`/api/applications/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      router.refresh()
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="board">
      {columns.map((column) => (
        <section className="column" key={column.stage}>
          <header>
            <h3>{STAGE_LABEL[column.stage as Stage] ?? column.stage}</h3>
            <span>{column.tickets.length}</span>
          </header>
          <ul>
            {column.tickets.map((ticket) => (
              <li key={ticket.id} className="ticket" data-tone={TONE[ticket.status] ?? 'quiet'}>
                <Link href={`/jobs/${ticket.jobId}`}>{ticket.title}</Link>
                <div className="sub">
                  {ticket.company}
                  {ticket.nextActionAt ? (
                    <>
                      {' · '}
                      <span style={{ color: ticket.overdue ? 'var(--accent)' : undefined }}>
                        {ticket.nextActionAt.slice(0, 10)}
                      </span>
                    </>
                  ) : null}
                </div>
                <form onSubmit={(event) => event.preventDefault()}>
                  <label className="sr" htmlFor={`move-${ticket.id}`}>
                    Move {ticket.title}
                  </label>
                  <select
                    id={`move-${ticket.id}`}
                    value={ticket.status}
                    disabled={busy === ticket.id}
                    onChange={(event) => move(ticket.id, event.target.value)}
                  >
                    {PIPELINE_STAGES.map((stage) => (
                      <option key={stage} value={stage}>
                        {STAGE_LABEL[stage]}
                      </option>
                    ))}
                  </select>
                </form>
              </li>
            ))}
            {column.tickets.length === 0 ? <li className="small muted" style={{ padding: '0.3rem 0.1rem' }}>Empty</li> : null}
          </ul>
        </section>
      ))}
    </div>
  )
}
