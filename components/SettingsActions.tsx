'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

export function SettingsActions() {
  const router = useRouter()
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function wipe() {
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/data/wipe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirm }),
      })
      if (!response.ok) {
        setError('Type DELETE exactly. Nothing was removed.')
        return
      }
      router.replace('/login')
      router.refresh()
    } catch {
      setError('Could not reach the app.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <section className="panel">
        <div className="panel-head">
          <h2>Export</h2>
          <span className="hint">everything, as JSON</span>
        </div>
        <p className="small muted">
          One file with your profile, jobs, scores, applications and answers. Local-first means you can leave with your
          data at any time.
        </p>
        <div className="form-actions">
          <a className="btn secondary" href="/api/data/export">
            Download JSON
          </a>
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Delete everything</h2>
          <span className="hint">cannot be undone</span>
        </div>
        <p className="small muted">
          Removes every job, score, application and answer. Your passphrase stays, so you can start again from an empty
          console.
        </p>
        <div className="field" style={{ maxWidth: '18rem', marginTop: '0.6rem' }}>
          <label htmlFor="confirm">Type DELETE to confirm</label>
          <input id="confirm" value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="off" />
        </div>
        {error ? <p className="error">{error}</p> : null}
        <div className="form-actions">
          <button type="button" className="btn accent" onClick={wipe} disabled={confirm !== 'DELETE' || busy}>
            {busy ? 'Deleting…' : 'Delete all data'}
          </button>
        </div>
      </section>
    </div>
  )
}
