'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

export function ResetPasswordForm({ token }: { token: string }) {
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const passwordsMatch = password.length > 0 && password === confirmPassword
  const canSubmit = token.length > 0 && password.length >= 10 && passwordsMatch

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!canSubmit) return
    setBusy(true)
    setError('')

    try {
      const response = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, password, confirmPassword }),
      })

      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string }
        setError(data.error ?? 'Could not reset the password.')
        return
      }

      router.replace('/login?reset=1')
      router.refresh()
    } catch {
      setError('Could not reach the app. Is the server running?')
    } finally {
      setBusy(false)
    }
  }

  if (!token) {
    return (
      <div>
        <p className="error" role="alert">
          This link has no token. Request a new reset email.
        </p>
        <p className="small muted" style={{ marginTop: '0.9rem' }}>
          <Link href="/forgot-password">Send a reset link</Link>
        </p>
      </div>
    )
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="field" style={{ marginBottom: '0.9rem' }}>
        <label htmlFor="password">New password</label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={10}
          autoFocus
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
        <span className="help">At least 10 characters.</span>
      </div>

      <div className="field" style={{ marginBottom: '0.9rem' }}>
        <label htmlFor="confirm-password">Confirm the new password</label>
        <input
          id="confirm-password"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          minLength={10}
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          required
        />
        {confirmPassword.length > 0 && !passwordsMatch ? (
          <span className="help" data-tone="bad">
            Passwords do not match.
          </span>
        ) : null}
      </div>

      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="form-actions">
        <button type="submit" className="btn accent" disabled={busy || !canSubmit}>
          {busy ? 'Saving…' : 'Set the new password'}
        </button>
      </div>

      <p className="small muted" style={{ marginTop: '0.9rem' }}>
        This signs out every device that was using the old password.
      </p>
    </form>
  )
}
