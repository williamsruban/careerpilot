'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

type Mode = 'passphrase' | 'email'

export function LoginForm() {
  const router = useRouter()
  const [mode, setMode] = useState<Mode>('passphrase')
  const [passphrase, setPassphrase] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const canSubmit = mode === 'passphrase' ? passphrase.length > 0 : email.trim().length > 0 && password.length > 0

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')

    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(mode === 'passphrase' ? { passphrase } : { email, password }),
      })

      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string }
        setError(data.error ?? 'That did not work. Try again.')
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

  return (
    <form onSubmit={submit} noValidate>
      <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.9rem' }}>
        <button
          type="button"
          className="chip"
          data-tone={mode === 'passphrase' ? 'active' : 'quiet'}
          onClick={() => {
            setMode('passphrase')
            setError('')
          }}
        >
          Passphrase
        </button>
        <button
          type="button"
          className="chip"
          data-tone={mode === 'email' ? 'active' : 'quiet'}
          onClick={() => {
            setMode('email')
            setError('')
          }}
        >
          Email and password
        </button>
      </div>

      {mode === 'passphrase' ? (
        <div className="field" style={{ marginBottom: '0.9rem' }}>
          <label htmlFor="passphrase">Passphrase</label>
          <input
            id="passphrase"
            name="passphrase"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
            required
          />
          <span className="help">The owner door. Five attempts per fifteen minutes.</span>
        </div>
      ) : (
        <>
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
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </div>
        </>
      )}

      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="form-actions">
        <button type="submit" className="btn accent" disabled={busy || !canSubmit}>
          {busy ? 'Checking…' : 'Open the console'}
        </button>
      </div>

      <p className="small muted" style={{ marginTop: '0.9rem' }}>
        New here? <Link href="/register">Create an account</Link>.
      </p>
    </form>
  )
}
