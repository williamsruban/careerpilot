'use client'

import Link from 'next/link'
import { useState } from 'react'

export function ResendVerificationForm() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')

    try {
      const response = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email }),
      })

      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string }
        setError(data.error ?? 'Could not send the link. Try again.')
        return
      }

      setSent(true)
    } catch {
      setError('Could not reach the app. Is the server running?')
    } finally {
      setBusy(false)
    }
  }

  if (sent) {
    return (
      <p className="notice" role="status">
        If that address needs verifying, a new link is on its way. Check the inbox and the spam
        folder.
      </p>
    )
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="field" style={{ marginBottom: '0.9rem' }}>
        <label htmlFor="email">Email</label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          autoFocus
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
      </div>

      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="form-actions">
        <button type="submit" className="btn accent" disabled={busy || !email.trim()}>
          {busy ? 'Sending…' : 'Resend the verification link'}
        </button>
      </div>

      <p className="small muted" style={{ marginTop: '0.9rem' }}>
        <Link href="/login">Back to sign in</Link>
      </p>
    </form>
  )
}
