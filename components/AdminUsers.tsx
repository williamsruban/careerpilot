'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { AdminUserView } from '@/lib/admin'

function when(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

export function AdminUsers({ users }: { users: AdminUserView[] }) {
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  const [draft, setDraft] = useState<Record<string, { status: string; role: string }>>(() =>
    Object.fromEntries(users.map((user) => [user.id, { status: user.status, role: user.role }])),
  )

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return users
    return users.filter(
      (user) =>
        user.name.toLowerCase().includes(needle) ||
        (user.email ?? '').toLowerCase().includes(needle) ||
        user.id.toLowerCase().includes(needle),
    )
  }, [query, users])

  async function change(user: AdminUserView, field: 'status' | 'role', value: string) {
    setBusy(`${user.id}:${field}`)
    setError('')
    setNote('')

    try {
      const response = await fetch(`/api/admin/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ [field]: value }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        setError(data.error ?? 'Could not update that account.')
        // Put the control back on the value the server still holds.
        setDraft((current) => ({
          ...current,
          [user.id]: {
            ...current[user.id],
            [field]: field === 'status' ? user.status : user.role,
          },
        }))
        return
      }

      setNote(`${user.name || user.email || user.id}: ${field} updated.`)
      router.refresh()
    } catch {
      setError('Could not reach the app. Is the server running?')
    } finally {
      setBusy('')
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Accounts</h2>
        <span className="hint">{users.length} total</span>
      </div>

      <div className="field">
        <label htmlFor="admin-search">Search</label>
        <input
          id="admin-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Name, email or id"
        />
      </div>

      {error ? (
        <p className="error" role="alert" style={{ marginTop: '0.75rem' }}>
          {error}
        </p>
      ) : null}
      {note ? (
        <p className="success" role="status" style={{ marginTop: '0.75rem' }}>
          {note}
        </p>
      ) : null}

      <div className="table-wrap" style={{ marginTop: '0.75rem' }}>
        <table>
          <thead>
            <tr>
              <th>Account</th>
              <th>Role</th>
              <th>Status</th>
              <th>Plan</th>
              <th>Data</th>
              <th>Last sign-in</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((user) => {
              const values = draft[user.id] ?? { status: user.status, role: user.role }
              return (
                <tr key={user.id}>
                  <td>
                    <strong>{user.name || 'Unnamed'}</strong>
                    <div className="muted small">{user.email ?? 'no email'}</div>
                    {user.protected ? <div className="muted small">owner · protected</div> : null}
                  </td>
                  <td>
                    <select
                      aria-label={`Role for ${user.name || user.id}`}
                      value={values.role}
                      disabled={user.protected || busy === `${user.id}:role`}
                      onChange={(event) => {
                        const role = event.target.value
                        setDraft((current) => ({
                          ...current,
                          [user.id]: { ...values, role },
                        }))
                        void change(user, 'role', role)
                      }}
                    >
                      <option value="USER">USER</option>
                      <option value="ADMIN">ADMIN</option>
                    </select>
                  </td>
                  <td>
                    <select
                      aria-label={`Status for ${user.name || user.id}`}
                      value={values.status}
                      disabled={user.protected || busy === `${user.id}:status`}
                      onChange={(event) => {
                        const status = event.target.value
                        setDraft((current) => ({
                          ...current,
                          [user.id]: { ...values, status },
                        }))
                        void change(user, 'status', status)
                      }}
                    >
                      <option value="ACTIVE">ACTIVE</option>
                      <option value="SUSPENDED">SUSPENDED</option>
                      <option value="DEACTIVATED">DEACTIVATED</option>
                    </select>
                  </td>
                  <td>
                    <span className="chip" data-tone={user.plan === 'PRO' ? 'go' : 'quiet'}>
                      {user.plan}
                    </span>
                    {user.currentPeriodEnd ? (
                      <div className="muted small">until {when(user.currentPeriodEnd)}</div>
                    ) : null}
                  </td>
                  <td className="muted small">
                    {user.counts.jobs} jobs · {user.counts.applications} applications ·{' '}
                    {user.counts.resumes} resumes
                  </td>
                  <td className="muted small">{when(user.lastLoginAt)}</td>
                  <td className="muted small">{when(user.createdAt)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {visible.length === 0 ? <p className="muted">No accounts match.</p> : null}
    </section>
  )
}
