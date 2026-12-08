'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

export function AdminCancelSubscription({ id }: { id: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function cancel(immediate: boolean) {
    const prompt = immediate
      ? 'End this subscription immediately? Access stops now.'
      : 'Cancel at the end of the paid period?'
    if (!window.confirm(prompt)) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/admin/billing/subscriptions', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, immediate }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        setError(data.error ?? 'Could not cancel.')
        return
      }
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <div className="form-actions" style={{ marginTop: 0 }}>
        <button type="button" className="btn ghost small" disabled={busy} onClick={() => cancel(false)}>
          Cancel at end
        </button>
        <button type="button" className="btn ghost small" disabled={busy} onClick={() => cancel(true)}>
          End now
        </button>
      </div>
      {error ? <p className="error small">{error}</p> : null}
    </div>
  )
}
