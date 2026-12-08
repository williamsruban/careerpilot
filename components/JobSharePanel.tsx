'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

export interface ShareRow {
  id: string
  grantee: { id: string; name: string; email: string | null }
  status: string
  note: string | null
}

export interface AccessRow {
  id: string
  requester: { id: string; name: string; email: string | null }
  message: string | null
  status: string
}

async function call(url: string, method: string, body?: unknown) {
  const response = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = (await response.json().catch(() => ({}))) as { error?: string }
  if (!response.ok) throw new Error(data.error ?? 'The action failed.')
  return data
}

export function JobSharePanel({
  jobId,
  visibility,
  moderationStatus,
  shares,
  requests,
}: {
  jobId: string
  visibility: string
  moderationStatus: string
  shares: ShareRow[]
  requests: AccessRow[]
}) {
  const router = useRouter()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [email, setEmail] = useState('')
  const [shareNote, setShareNote] = useState('')

  async function run(key: string, action: () => Promise<unknown>, message = '') {
    setBusy(key)
    setError('')
    setNote('')
    try {
      await action()
      if (message) setNote(message)
      router.refresh()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The action failed.')
    } finally {
      setBusy('')
    }
  }

  async function share(event: React.FormEvent) {
    event.preventDefault()
    await run(
      'share',
      () =>
        call(`/api/jobs/${jobId}/share`, 'POST', {
          granteeEmail: email.trim(),
          note: shareNote.trim() || undefined,
        }),
      'Access granted. The job is now in their Shared jobs page.',
    )
    setEmail('')
    setShareNote('')
  }

  const pending = requests.filter((request) => request.status === 'PENDING')

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Sharing</h2>
        <span className="hint">
          {visibility.toLowerCase()}
          {visibility === 'PUBLIC' ? ` · ${moderationStatus.toLowerCase()}` : ''}
        </span>
      </div>

      <div className="field">
        <label htmlFor="job-visibility">Who can see this job</label>
        <select
          id="job-visibility"
          value={visibility}
          disabled={busy !== ''}
          onChange={(event) =>
            run(
              'visibility',
              () => call(`/api/jobs/${jobId}/visibility`, 'PATCH', { visibility: event.target.value }),
              'Visibility updated.',
            )
          }
        >
          <option value="PRIVATE">Private — only me</option>
          <option value="SHARED">Shared — people I choose</option>
          <option value="PUBLIC">Public — discovery after review</option>
        </select>
        <span className="help">
          {visibility === 'PUBLIC'
            ? 'A public listing is reviewed before it appears in Discover jobs.'
            : 'Sharing never moves the job; recipients get their own private copy when they save it.'}
        </span>
      </div>

      <form onSubmit={share} noValidate style={{ marginTop: '1rem' }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="share-email">Share with (account email)</label>
            <input
              id="share-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="teammate@example.com"
              required
            />
          </div>
          <div className="field">
            <label htmlFor="share-note">Note (optional)</label>
            <input
              id="share-note"
              type="text"
              value={shareNote}
              onChange={(event) => setShareNote(event.target.value)}
              placeholder="Thought this fits you"
            />
          </div>
        </div>
        <div className="form-actions">
          <button type="submit" className="btn accent small" disabled={busy !== '' || !email.trim()}>
            {busy === 'share' ? 'Sharing…' : 'Share job'}
          </button>
        </div>
      </form>

      {error ? <p className="error small">{error}</p> : null}
      {note ? <p className="notice small">{note}</p> : null}

      {pending.length > 0 ? (
        <div style={{ marginTop: '1rem' }}>
          <h3 style={{ marginBottom: '0.4rem' }}>Access requests</h3>
          <ul className="list">
            {pending.map((request) => (
              <li key={request.id}>
                <div className="what">
                  <strong>{request.requester.name}</strong>
                  <span>{request.requester.email ?? request.requester.id}</span>
                  {request.message ? <span className="muted small">“{request.message}”</span> : null}
                </div>
                <div className="form-actions" style={{ marginTop: 0 }}>
                  <button
                    type="button"
                    className="btn small accent"
                    disabled={busy !== ''}
                    onClick={() =>
                      run('request', () =>
                        call('/api/jobs/access-requests', 'PATCH', { id: request.id, action: 'approve' }),
                      )
                    }
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    className="btn small ghost"
                    disabled={busy !== ''}
                    onClick={() =>
                      run('request', () =>
                        call('/api/jobs/access-requests', 'PATCH', { id: request.id, action: 'reject' }),
                      )
                    }
                  >
                    Reject
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {shares.length > 0 ? (
        <div style={{ marginTop: '1rem' }}>
          <h3 style={{ marginBottom: '0.4rem' }}>People with access</h3>
          <ul className="list">
            {shares.map((share) => (
              <li key={share.id}>
                <div className="what">
                  <strong>{share.grantee.name}</strong>
                  <span>
                    {share.grantee.email ?? share.grantee.id} ·{' '}
                    <span data-tone={share.status === 'ACTIVE' ? 'go' : undefined}>
                      {share.status.toLowerCase()}
                    </span>
                  </span>
                  {share.note ? <span className="muted small">“{share.note}”</span> : null}
                </div>
                {share.status === 'ACTIVE' ? (
                  <button
                    type="button"
                    className="btn ghost small"
                    disabled={busy !== ''}
                    onClick={() =>
                      run(
                        'revoke',
                        () => call(`/api/jobs/${jobId}/share`, 'DELETE', { granteeId: share.grantee.id }),
                        'Access revoked.',
                      )
                    }
                  >
                    Revoke
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}
