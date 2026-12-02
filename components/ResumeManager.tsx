'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

export interface ResumeListItem {
  id: string
  name: string
  isDefault: boolean
  sourceFilename: string | null
  createdAt: string
  preview: string
  parsed: {
    name: string
    email: string
    phone: string
    headline: string
    summary: string
    skills: string[]
    yearsExperience: number | null
    wordCount: number
    warnings: string[]
  }
}

export function ResumeManager({
  variants,
  limit,
  used,
  plan,
}: {
  variants: ResumeListItem[]
  limit: number
  used: number
  plan: string
}) {
  const router = useRouter()
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [makeDefault, setMakeDefault] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const [editing, setEditing] = useState<{ id: string; name: string; content: string } | null>(null)

  const atLimit = used >= limit

  async function create(event: React.FormEvent) {
    event.preventDefault()
    setBusy('create')
    setError('')
    setNote('')

    try {
      let response: Response
      if (file) {
        const form = new FormData()
        form.set('file', file)
        if (name.trim()) form.set('name', name)
        form.set('isDefault', String(makeDefault))
        response = await fetch('/api/resumes', { method: 'POST', body: form })
      } else {
        response = await fetch('/api/resumes', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: name.trim(), content: text, isDefault: makeDefault }),
        })
      }

      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        setError(data.error ?? 'Could not save the resume.')
        return
      }

      setName('')
      setText('')
      setFile(null)
      setMakeDefault(false)
      setNote('Resume parsed and saved. Check the parsed details below.')
      router.refresh()
    } catch {
      setError('Could not reach the app. Is the server running?')
    } finally {
      setBusy('')
    }
  }

  async function startEdit(id: string) {
    setBusy(id)
    setError('')
    setNote('')

    try {
      const response = await fetch(`/api/resumes/${id}`)
      const data = (await response.json().catch(() => ({}))) as {
        error?: string
        resume?: { id: string; name: string; contentMd: string }
      }
      if (!response.ok || !data.resume) {
        setError(data.error ?? 'Could not load that resume.')
        return
      }
      setEditing({ id: data.resume.id, name: data.resume.name, content: data.resume.contentMd })
    } catch {
      setError('Could not reach the app. Is the server running?')
    } finally {
      setBusy('')
    }
  }

  async function saveEdit(event: React.FormEvent) {
    event.preventDefault()
    if (!editing) return

    setBusy('edit')
    setError('')
    setNote('')

    try {
      const response = await fetch(`/api/resumes/${editing.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: editing.name.trim(), content: editing.content }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        setError(data.error ?? 'Could not save the changes.')
        return
      }

      setEditing(null)
      setNote('Resume updated and re-parsed.')
      router.refresh()
    } catch {
      setError('Could not reach the app. Is the server running?')
    } finally {
      setBusy('')
    }
  }

  async function makeDefaultVariant(id: string) {
    setBusy(id)
    setError('')
    try {
      const response = await fetch(`/api/resumes/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ isDefault: true }),
      })
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string }
        setError(data.error ?? 'Could not change the default.')
        return
      }
      router.refresh()
    } finally {
      setBusy('')
    }
  }

  async function remove(id: string) {
    if (!window.confirm('Delete this resume and its tailoring history?')) return
    setBusy(id)
    setError('')
    try {
      const response = await fetch(`/api/resumes/${id}`, { method: 'DELETE' })
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string }
        setError(data.error ?? 'Could not delete the resume.')
        return
      }
      if (editing?.id === id) setEditing(null)
      router.refresh()
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="stack">
      <section className="panel">
        <div className="panel-head">
          <h2>Saved resumes</h2>
          <span className="hint">
            {used} of {limit} on {plan}
          </span>
        </div>

        {variants.length === 0 ? (
          <p className="muted small">No resume yet. Add one below; the parser reads the sections it can find.</p>
        ) : (
          <ul className="list">
            {variants.map((variant) => (
              <li key={variant.id} className="resume-row">
                <div className="what">
                  <strong>
                    {variant.name}{' '}
                    {variant.isDefault ? (
                      <span className="chip" data-tone="active">
                        default
                      </span>
                    ) : null}
                  </strong>
                  <span>
                    {variant.parsed.name || 'name not detected'} · {variant.parsed.email || 'no email'} ·{' '}
                    {variant.parsed.wordCount} words · {variant.parsed.skills.length} skills
                  </span>
                  {variant.sourceFilename ? <span>from {variant.sourceFilename}</span> : null}
                  {variant.parsed.warnings.length ? (
                    <span className="resume-warning">{variant.parsed.warnings[0]}</span>
                  ) : null}
                  <details className="resume-details">
                    <summary>Parsed details</summary>
                    <div className="small">
                      <p>
                        <b>Contact:</b> {variant.parsed.email || '—'} · {variant.parsed.phone || '—'}
                      </p>
                      <p>
                        <b>Skills:</b> {variant.parsed.skills.slice(0, 24).join(' · ') || 'none detected'}
                      </p>
                      {variant.parsed.summary ? <p>{variant.parsed.summary}</p> : null}
                      {variant.parsed.warnings.length ? (
                        <ul className="list">
                          {variant.parsed.warnings.map((warning) => (
                            <li key={warning}>{warning}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  </details>
                </div>
                <div className="actions">
                  <button
                    type="button"
                    className="btn secondary small"
                    onClick={() => startEdit(variant.id)}
                    disabled={busy !== ''}
                  >
                    Edit
                  </button>
                  {!variant.isDefault ? (
                    <button
                      type="button"
                      className="btn secondary small"
                      onClick={() => makeDefaultVariant(variant.id)}
                      disabled={busy !== ''}
                    >
                      Make default
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={() => remove(variant.id)}
                    disabled={busy !== ''}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {editing ? (
        <section className="panel">
          <div className="panel-head">
            <h2>Edit resume</h2>
            <span className="hint">saving re-parses the text</span>
          </div>

          <form onSubmit={saveEdit} noValidate>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="edit-resume-name">Name</label>
                <input
                  id="edit-resume-name"
                  type="text"
                  value={editing.name}
                  onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                  disabled={busy === 'edit'}
                />
              </div>
            </div>

            <div className="field" style={{ marginTop: '0.75rem' }}>
              <label htmlFor="edit-resume-text">Resume text</label>
              <textarea
                id="edit-resume-text"
                rows={16}
                value={editing.content}
                onChange={(event) => setEditing({ ...editing, content: event.target.value })}
                disabled={busy === 'edit'}
              />
              <span className="help">
                {editing.content.length.toLocaleString()} characters. Contact details, sections and
                skills are re-read when you save.
              </span>
            </div>

            {error ? (
              <p className="error" role="alert" style={{ marginTop: '0.75rem' }}>
                {error}
              </p>
            ) : null}

            <div className="form-actions">
              <button
                type="submit"
                className="btn accent"
                disabled={
                  busy === 'edit' || editing.name.trim().length < 2 || editing.content.trim().length < 40
                }
              >
                {busy === 'edit' ? 'Saving…' : 'Save changes'}
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  setEditing(null)
                  setError('')
                }}
                disabled={busy === 'edit'}
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="panel">
        <div className="panel-head">
          <h2>Add a resume</h2>
          <span className="hint">PDF, DOCX, TXT or Markdown · parsed locally</span>
        </div>

        {atLimit ? (
          <p className="note warn">
            You have used all {limit} resume profiles on {plan}. Delete one to add another. Pro keeps 3.
          </p>
        ) : null}

        <form onSubmit={create} noValidate>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="resume-name">Name (optional for a file)</label>
              <input
                id="resume-name"
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Full stack — React, Node"
                disabled={atLimit}
              />
            </div>

            <div className="field">
              <label htmlFor="resume-file">Upload a file</label>
              <input
                id="resume-file"
                type="file"
                accept=".pdf,.docx,.txt,.md,.markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                disabled={atLimit}
              />
              <span className="help">Up to 5 MB. A scanned PDF with no text layer cannot be parsed.</span>
            </div>

            <div className="field wide">
              <label htmlFor="resume-text">Or paste the resume text</label>
              <textarea
                id="resume-text"
                rows={10}
                value={text}
                onChange={(event) => {
                  setText(event.target.value)
                  if (event.target.value) setFile(null)
                }}
                placeholder="Paste the full resume here if the file does not parse."
                disabled={atLimit || Boolean(file)}
              />
            </div>
          </div>

          <label className="check" style={{ marginTop: '0.75rem' }}>
            <input
              type="checkbox"
              checked={makeDefault}
              onChange={(event) => setMakeDefault(event.target.checked)}
              disabled={atLimit}
            />
            <span>Make this the default resume for new applications.</span>
          </label>

          {error ? (
            <p className="error" role="alert" style={{ marginTop: '0.75rem' }}>
              {error}
            </p>
          ) : null}
          {note ? (
            <p className="notice" role="status" style={{ marginTop: '0.75rem' }}>
              {note}
            </p>
          ) : null}

          <div className="form-actions">
            <button
              type="submit"
              className="btn accent"
              disabled={busy === 'create' || atLimit || (!file && text.trim().length < 40)}
            >
              {busy === 'create' ? 'Parsing…' : 'Save and parse'}
            </button>
            <span className="small muted">Nothing is sent to an external parser.</span>
          </div>
        </form>
      </section>
    </div>
  )
}
