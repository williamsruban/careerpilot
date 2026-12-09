'use client'

import { useState } from 'react'

export interface ExtensionTokenView {
  id: string
  name: string
  createdAt: string
  lastUsedAt: string | null
  expiresAt: string | null
  revokedAt: string | null
}

function when(iso: string | null): string {
  if (!iso) return 'never'
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function ExtensionTokens({ initial }: { initial: ExtensionTokenView[] }) {
  const [tokens, setTokens] = useState(initial)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [issued, setIssued] = useState('')
  const [copied, setCopied] = useState(false)

  const active = tokens.filter((token) => !token.revokedAt)

  async function create(event: React.FormEvent) {
    event.preventDefault()
    setBusy('create')
    setError('')
    setIssued('')
    setCopied(false)

    try {
      const response = await fetch('/api/extension/tokens', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: name.trim() || 'Browser extension' }),
      })
      const data = (await response.json().catch(() => ({}))) as {
        error?: string
        token?: string
        tokenView?: ExtensionTokenView
      }
      if (!response.ok || !data.token || !data.tokenView) {
        setError(data.error ?? 'Could not create a token.')
        return
      }

      setTokens((current) => [data.tokenView as ExtensionTokenView, ...current])
      setIssued(data.token)
      setName('')
    } catch {
      setError('Could not reach the app. Is the server running?')
    } finally {
      setBusy('')
    }
  }

  async function revoke(id: string) {
    setBusy(id)
    setError('')
    try {
      const response = await fetch(`/api/extension/tokens/${id}`, { method: 'DELETE' })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        setError(data.error ?? 'Could not revoke that token.')
        return
      }
      setTokens((current) =>
        current.map((token) =>
          token.id === id ? { ...token, revokedAt: new Date().toISOString() } : token,
        ),
      )
      if (issued) setIssued('')
    } catch {
      setError('Could not reach the app. Is the server running?')
    } finally {
      setBusy('')
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(issued)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Connected browsers</h2>
        <span className="hint">{active.length} active</span>
      </div>

      <p className="muted">
        The extension uses its own revocable token, not your dashboard cookie. Create one per browser,
        paste it into the extension popup, and revoke it here if a device is lost.
      </p>

      <form onSubmit={create} className="form-grid" style={{ marginTop: '0.75rem' }}>
        <div className="field">
          <label htmlFor="extension-token-name">Device name</label>
          <input
            id="extension-token-name"
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Chrome on work laptop"
            maxLength={60}
            disabled={busy === 'create'}
          />
        </div>
        <div className="form-actions">
          <button type="submit" className="btn accent" disabled={busy === 'create'}>
            {busy === 'create' ? 'Creating…' : 'Create token'}
          </button>
        </div>
      </form>

      {error ? (
        <p className="error" role="alert" style={{ marginTop: '0.75rem' }}>
          {error}
        </p>
      ) : null}

      {issued ? (
        <div className="note ok" style={{ marginTop: '0.75rem' }}>
          <p>
            <strong>Copy this token now.</strong> It will not be shown again.
          </p>
          <code style={{ display: 'block', wordBreak: 'break-all', margin: '0.4rem 0' }}>
            {issued}
          </code>
          <button type="button" className="btn secondary small" onClick={copy}>
            {copied ? 'Copied' : 'Copy token'}
          </button>
        </div>
      ) : null}

      <div className="table-wrap" style={{ marginTop: '0.75rem' }}>
        <table>
          <thead>
            <tr>
              <th>Device</th>
              <th>Created</th>
              <th>Last used</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {tokens.map((token) => (
              <tr key={token.id}>
                <td>{token.name}</td>
                <td className="muted small">{when(token.createdAt)}</td>
                <td className="muted small">{when(token.lastUsedAt)}</td>
                <td>
                  <span className="chip" data-tone={token.revokedAt ? 'quiet' : 'go'}>
                    {token.revokedAt ? 'revoked' : 'active'}
                  </span>
                </td>
                <td>
                  {!token.revokedAt ? (
                    <button
                      type="button"
                      className="btn secondary small"
                      onClick={() => revoke(token.id)}
                      disabled={busy === token.id}
                    >
                      {busy === token.id ? 'Revoking…' : 'Revoke'}
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {tokens.length === 0 ? (
        <p className="muted" style={{ marginTop: '0.75rem' }}>
          No tokens yet.
        </p>
      ) : null}
    </section>
  )
}
