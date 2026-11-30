'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

export function RescoreButton() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  async function run() {
    setBusy(true)
    setNote('')
    try {
      const response = await fetch('/api/match', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
      const data = (await response.json()) as { rescored?: number; error?: string }
      setNote(data.error ? data.error : `Re-scored ${data.rescored ?? 0} jobs.`)
      router.refresh()
    } catch {
      setNote('Could not rescore.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button type="button" className="btn secondary" onClick={run} disabled={busy}>
        {busy ? 'Scoring…' : 'Re-score all'}
      </button>
      {note ? <span className="small muted">{note}</span> : null}
    </>
  )
}
