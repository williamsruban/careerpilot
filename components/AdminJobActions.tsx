'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

async function call(url: string, method: string, body?: unknown) {
  const response = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = (await response.json().catch(() => ({}))) as { error?: string }
  if (!response.ok) throw new Error(data.error ?? 'The action failed.')
}

export function AdminJobActions({ jobId, featured, verified }: { jobId: string; featured: boolean; verified: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
      router.refresh()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The action failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <div className="form-actions" style={{ marginTop: 0, flexWrap: 'wrap' }}>
        <button type="button" className="btn small accent" disabled={busy} onClick={() => run(() => call(`/api/admin/jobs/${jobId}`, 'PATCH', { moderation: 'APPROVED' }))}>
          Approve
        </button>
        <button type="button" className="btn small ghost" disabled={busy} onClick={() => run(() => call(`/api/admin/jobs/${jobId}`, 'PATCH', { moderation: 'REJECTED' }))}>
          Reject
        </button>
        <button type="button" className="btn small ghost" disabled={busy} onClick={() => run(() => call(`/api/admin/jobs/${jobId}`, 'PATCH', { featured: !featured }))}>
          {featured ? 'Unfeature' : 'Feature'}
        </button>
        <button type="button" className="btn small ghost" disabled={busy} onClick={() => run(() => call(`/api/admin/jobs/${jobId}`, 'PATCH', { verified: !verified }))}>
          {verified ? 'Unverify' : 'Verify'}
        </button>
        <button
          type="button"
          className="btn small ghost"
          disabled={busy}
          onClick={() => {
            if (window.confirm('Delete this job permanently?')) run(() => call(`/api/admin/jobs/${jobId}`, 'DELETE'))
          }}
        >
          Delete
        </button>
      </div>
      {error ? <p className="error small">{error}</p> : null}
    </div>
  )
}
