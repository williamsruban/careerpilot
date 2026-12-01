'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

export function RegisterForm() {
  const router = useRouter()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [acceptTerms, setAcceptTerms] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const passwordsMatch = password.length > 0 && password === confirmPassword
  const canSubmit =
    name.trim().length >= 2 &&
    email.trim().length > 0 &&
    password.length >= 10 &&
    passwordsMatch &&
    acceptTerms

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!canSubmit) return
    setBusy(true)
    setError('')

    try {
      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, email, password, confirmPassword, acceptTerms }),
      })

      const data = (await response.json().catch(() => ({}))) as {
        error?: string
        verificationRequired?: boolean
      }

      if (!response.ok) {
        setError(data.error ?? 'Could not create the account.')
        return
      }

      if (data.verificationRequired) {
        setNotice(
          'Check your inbox. We sent a verification link; open it before signing in.',
        )
        return
      }

      router.replace('/overview')
      router.refresh()
    } catch {
      setError('Could not reach the app. Is the server running?')
    } finally {
      setBusy(false)
    }
  }

  if (notice) {
    return (
      <div>
        <p className="notice" role="status">
          {notice}
        </p>
        <p className="small muted" style={{ marginTop: '0.9rem' }}>
          Wrong address? <Link href="/register">Start again</Link>.
        </p>
        <p className="small muted">
          Already verified? <Link href="/login">Sign in</Link>.
        </p>
      </div>
    )
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="field" style={{ marginBottom: '0.9rem' }}>
        <label htmlFor="name">Full name</label>
        <input
          id="name"
          name="name"
          type="text"
          autoComplete="name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
        />
      </div>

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

      <div className="field" style={{ marginBottom: '0.9rem' }}>
        <label htmlFor="password">Password</label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={10}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
        <span className="help">At least 10 characters. Never reused from another site.</span>
      </div>

      <div className="field" style={{ marginBottom: '0.9rem' }}>
        <label htmlFor="confirm-password">Confirm password</label>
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

      <label className="check" style={{ marginBottom: '0.9rem' }}>
        <input
          type="checkbox"
          checked={acceptTerms}
          onChange={(event) => setAcceptTerms(event.target.checked)}
          required
        />
        <span>
          I accept the <Link href="/terms">terms and conditions</Link>.
        </span>
      </label>

      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="form-actions">
        <button type="submit" className="btn accent" disabled={busy || !canSubmit}>
          {busy ? 'Creating…' : 'Create the account'}
        </button>
      </div>

      <p className="small muted" style={{ marginTop: '0.9rem' }}>
        Already have one? <Link href="/login">Sign in</Link>.
      </p>
    </form>
  )
}
