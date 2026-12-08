'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

export function SaveSharedJobButton({ jobId, saved }: { jobId: string; saved: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/jobs/save', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jobId }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        setError(data.error ?? 'Could not save this job.')
        return
      }
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  if (saved) return <span className="chip" data-tone="go">Saved</span>

  return (
    <div>
      <button type="button" className="btn small" onClick={save} disabled={busy}>
        {busy ? 'Saving…' : 'Save copy'}
      </button>
      {error ? <p className="error small">{error}</p> : null}
    </div>
  )
}

export function AccessRequestActions({ requestId }: { requestId: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function decide(action: 'approve' | 'reject') {
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/jobs/access-requests', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: requestId, action }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        setError(data.error ?? 'Could not update the request.')
        return
      }
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="form-actions" style={{ marginTop: 0 }}>
      <button type="button" className="btn small accent" disabled={busy} onClick={() => decide('approve')}>
        Approve
      </button>
      <button type="button" className="btn small ghost" disabled={busy} onClick={() => decide('reject')}>
        Reject
      </button>
      {error ? <span className="error small">{error}</span> : null}
    </div>
  )
}

export function RevokeShareButton({ jobId, granteeId }: { jobId: string; granteeId: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function revoke() {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`/api/jobs/${jobId}/share`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ granteeId }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        setError(data.error ?? 'Could not revoke access.')
        return
      }
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <button type="button" className="btn small ghost" disabled={busy} onClick={revoke}>
        {busy ? 'Removing…' : 'Revoke'}
      </button>
      {error ? <p className="error small">{error}</p> : null}
    </div>
  )
}
