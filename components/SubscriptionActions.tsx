'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

export function CancelSubscriptionButton() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function cancel() {
    if (!window.confirm('Stop renewing at the end of the current period?')) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/billing/subscription', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cancel: true }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        setError(data.error ?? 'Could not cancel right now.')
        return
      }
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <button type="button" className="btn ghost small" onClick={cancel} disabled={busy}>
        {busy ? 'Cancelling…' : 'Cancel renewal'}
      </button>
      {error ? <p className="error small">{error}</p> : null}
    </div>
  )
}
