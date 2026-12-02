'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

export interface AlertView {
  id: string
  kind: string
  title: string
  body: string
  href: string | null
  advanced: boolean
  dueAt: string | null
  readAt: string | null
  createdAt: string
}

const KIND_LABEL: Record<string, string> = {
  DEADLINE_DUE: 'Due now',
  DEADLINE_SOON: 'Due soon',
  STALE_APPLICATION: 'Stale',
  HIGH_MATCH_JOB: 'Strong match',
}

export function AlertList({ alerts }: { alerts: AlertView[] }) {
  const router = useRouter()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  async function act(id: string, action: 'read' | 'dismissed') {
    setBusy(id)
    setError('')
    try {
      const response = await fetch(`/api/alerts/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ [action]: true }),
      })
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string }
        setError(data.error ?? 'Could not update the alert.')
        return
      }
      router.refresh()
    } catch {
      setError('Could not reach the app. Is the server running?')
    } finally {
      setBusy('')
    }
  }

  if (alerts.length === 0) {
    return (
      <p className="muted small">
        Nothing needs attention. Alerts are generated from your own pipeline: deadlines, stale
        applications and, on Pro, strong new matches.
      </p>
    )
  }

  return (
    <>
      {error ? (
        <p className="error" role="alert" style={{ marginBottom: '0.75rem' }}>
          {error}
        </p>
      ) : null}

      <ul className="list alert-list">
        {alerts.map((alert) => (
          <li key={alert.id} data-unread={alert.readAt ? 'false' : 'true'}>
            <div className="what">
              <span className="alert-kind">
                {KIND_LABEL[alert.kind] ?? alert.kind}
                {alert.advanced ? ' · Pro' : ''}
              </span>
              <strong>{alert.title}</strong>
              <span>{alert.body}</span>
              <span className="actions" style={{ marginTop: '0.35rem' }}>
                {alert.href ? (
                  <Link className="btn secondary small" href={alert.href}>
                    Open
                  </Link>
                ) : null}
                {!alert.readAt ? (
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={() => act(alert.id, 'read')}
                    disabled={busy === alert.id}
                  >
                    Mark read
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => act(alert.id, 'dismissed')}
                  disabled={busy === alert.id}
                >
                  Dismiss
                </button>
              </span>
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}
