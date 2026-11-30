'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { VAULT_FIELDS } from '@/lib/vault'

export function VaultForm({ initial }: { initial: Record<string, string> }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setNote('')
    setError('')

    const data = new FormData(event.currentTarget)
    const answers: Record<string, string> = {}
    for (const field of VAULT_FIELDS) {
      answers[field.key] = String(data.get(field.key) ?? '').trim()
    }

    try {
      const response = await fetch('/api/answers', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(answers),
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string }
        setError(body.error ?? 'Could not save.')
        return
      }
      setNote('Saved. The extension picks this up on its next fill.')
      router.refresh()
    } catch {
      setError('Could not reach the app.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <div className="form-grid">
        {VAULT_FIELDS.map((field) => (
          <div className="field" key={field.key}>
            <label htmlFor={field.key}>{field.label}</label>
            <input
              id={field.key}
              name={field.key}
              type={field.type === 'email' ? 'email' : 'text'}
              defaultValue={initial[field.key] ?? ''}
              autoComplete="off"
            />
            <span className="help">{field.hint}</span>
          </div>
        ))}
      </div>

      {error ? <p className="error">{error}</p> : null}
      {note ? <p className="note ok">{note}</p> : null}

      <div className="form-actions">
        <button type="submit" className="btn accent" disabled={busy}>
          {busy ? 'Saving…' : 'Save answers'}
        </button>
        <span className="small muted">Stored in your local database only.</span>
      </div>
    </form>
  )
}
