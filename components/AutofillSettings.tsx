'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

export function AutofillSettings({
  cap,
  rules,
}: {
  cap: number
  rules: { id: string; host: string; enabled: boolean; verified: boolean; fields: number }[]
}) {
  const router = useRouter()
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')

  async function saveCap(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy('cap')
    setNote('')
    const data = new FormData(event.currentTarget)
    const value = String(data.get('cap') ?? '20')

    try {
      const response = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key: 'autofill.dailyCap', value }),
      })
      setNote(response.ok ? 'Cap saved.' : 'Could not save the cap.')
      router.refresh()
    } finally {
      setBusy('')
    }
  }

  async function toggle(id: string, enabled: boolean) {
    setBusy(id)
    try {
      await fetch('/api/autofill-rules', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, enabled }),
      })
      router.refresh()
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="stack">
      <form onSubmit={saveCap} className="panel">
        <div className="panel-head">
          <h2>Daily cap</h2>
          <span className="hint">fills per 24 hours, enforced by the server</span>
        </div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="cap">Maximum fills</label>
            <input id="cap" name="cap" type="number" min={1} max={200} defaultValue={cap} />
            <span className="help">
              A fill is counted per form. The cap exists so this cannot become a bulk applier; keep it low.
            </span>
          </div>
        </div>
        <div className="form-actions">
          <button type="submit" className="btn" disabled={busy === 'cap'}>
            {busy === 'cap' ? 'Saving…' : 'Save cap'}
          </button>
          {note ? <span className="small muted">{note}</span> : null}
        </div>
      </form>

      <section className="panel">
        <div className="panel-head">
          <h2>Learned domains</h2>
          <span className="hint">one mapping per host</span>
        </div>

        {rules.length === 0 ? (
          <p className="small muted">No domains yet. The first fill on a site records what worked.</p>
        ) : (
          <div className="table-wrap" style={{ border: 0 }}>
            <table>
              <thead>
                <tr>
                  <th>Host</th>
                  <th className="num">Fields</th>
                  <th>Mapping</th>
                  <th>Enabled</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => (
                  <tr key={rule.id}>
                    <td>{rule.host}</td>
                    <td className="num">{rule.fields}</td>
                    <td>
                      <span className="chip" data-tone={rule.verified ? 'go' : 'quiet'}>
                        {rule.verified ? 'verified' : 'unverified'}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className={rule.enabled ? 'btn secondary small' : 'btn ghost small'}
                        onClick={() => toggle(rule.id, !rule.enabled)}
                        disabled={busy === rule.id}
                      >
                        {rule.enabled ? 'On' : 'Off'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
