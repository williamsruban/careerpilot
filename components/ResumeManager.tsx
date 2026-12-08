'use client'

import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'

export interface ResumeVersionItem {
  id: string
  name: string
  version: number
  isDefault: boolean
  groupId: string | null
  sourceFilename: string | null
  createdAt: string
  hasFile: boolean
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

export interface ResumeGroupItem {
  groupId: string
  name: string
  activeId: string
  activeVersion: number
  versions: ResumeVersionItem[]
}

type EditState = { id: string; name: string; content: string }

type ProfileDraft = {
  id: string
  fullName: string
  email: string
  phone: string
  headline: string
  summary: string
}

const ACCEPT =
  '.pdf,.docx,.txt,.md,.markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown'

export function ResumeManager({
  groups,
  limit,
  used,
  plan,
}: {
  groups: ResumeGroupItem[]
  limit: number
  used: number
  plan: string
}) {
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
  const [targetGroup, setTargetGroup] = useState('')
  const [makeActive, setMakeActive] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const [editing, setEditing] = useState<EditState | null>(null)
  const [syncing, setSyncing] = useState<ProfileDraft | null>(null)

  const atLimit = used >= limit

  function pickFile(next: File | null) {
    setFile(next)
    if (next) setText('')
  }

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
        if (targetGroup) form.set('groupId', targetGroup)
        form.set('isDefault', String(makeActive))
        response = await fetch('/api/resumes', { method: 'POST', body: form })
      } else {
        response = await fetch('/api/resumes', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: name.trim(),
            content: text,
            isDefault: makeActive,
            groupId: targetGroup || undefined,
          }),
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
      setMakeActive(false)
      setTargetGroup('')
      setNote(targetGroup ? 'New version parsed and added to that resume.' : 'Resume parsed and saved.')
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
      setNote('Resume text updated and re-parsed.')
      router.refresh()
    } catch {
      setError('Could not reach the app. Is the server running?')
    } finally {
      setBusy('')
    }
  }

  async function activate(id: string) {
    setBusy(id)
    setError('')
    setNote('')
    try {
      const response = await fetch(`/api/resumes/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ activate: true }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string; rescored?: number | null }
      if (!response.ok) {
        setError(data.error ?? 'Could not activate this version.')
        return
      }
      setNote(
        data.rescored ? `Version activated and ${data.rescored} job matches recalculated.` : 'Version activated.',
      )
      router.refresh()
    } finally {
      setBusy('')
    }
  }

  async function remove(id: string) {
    if (!window.confirm('Delete this resume version? The uploaded file and tailoring history go with it.')) return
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
      if (syncing?.id === id) setSyncing(null)
      router.refresh()
    } finally {
      setBusy('')
    }
  }

  function startSync(version: ResumeVersionItem) {
    setSyncing({
      id: version.id,
      fullName: version.parsed.name,
      email: version.parsed.email,
      phone: version.parsed.phone,
      headline: version.parsed.headline,
      summary: version.parsed.summary,
    })
  }

  async function syncProfile(event: React.FormEvent) {
    event.preventDefault()
    if (!syncing) return
    setBusy('sync')
    setError('')
    setNote('')
    try {
      const response = await fetch(`/api/resumes/${syncing.id}/profile`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fullName: syncing.fullName,
          email: syncing.email,
          phone: syncing.phone,
          headline: syncing.headline,
          summary: syncing.summary,
        }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string; rescored?: number | null }
      if (!response.ok) {
        setError(data.error ?? 'Could not copy these details to your profile.')
        return
      }
      setSyncing(null)
      setNote(
        data.rescored
          ? `Profile updated from the resume and ${data.rescored} job matches recalculated.`
          : 'Profile updated from the resume.',
      )
      router.refresh()
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="stack">
      <section className="panel">
        <div className="panel-head">
          <h2>Resume profiles</h2>
          <span className="hint">
            {used} of {limit} on {plan}
          </span>
        </div>

        {groups.length === 0 ? (
          <p className="muted small">No resume yet. Upload one below; the parser reads the sections it can find.</p>
        ) : (
          <div className="stack">
            {groups.map((group) => {
              const active = group.versions.find((version) => version.id === group.activeId) ?? group.versions[0]
              return (
                <section key={group.groupId} className="resume-group panel" style={{ background: 'transparent' }}>
                  <div className="panel-head">
                    <h3 style={{ margin: 0 }}>{group.name}</h3>
                    <span className="hint">
                      v{group.activeVersion} active · {group.versions.length} version
                      {group.versions.length === 1 ? '' : 's'}
                    </span>
                  </div>

                  <ul className="list">
                    {group.versions.map((version) => (
                      <li key={version.id} className="resume-row">
                        <div className="what">
                          <strong>
                            v{version.version} · {version.name}{' '}
                            {version.isDefault ? (
                              <span className="chip" data-tone="active">
                                active
                              </span>
                            ) : null}
                          </strong>
                          <span>
                            {version.parsed.name || 'name not detected'} ·{' '}
                            {version.parsed.email || 'no email'} · {version.parsed.wordCount} words ·{' '}
                            {version.parsed.skills.length} skills
                          </span>
                          <span className="small muted">
                            {version.sourceFilename ? `from ${version.sourceFilename} · ` : ''}
                            {new Date(version.createdAt).toLocaleDateString('en-IN')}
                          </span>
                          {version.parsed.warnings.length ? (
                            <span className="resume-warning">{version.parsed.warnings[0]}</span>
                          ) : null}
                          <details className="resume-details">
                            <summary>Parsed details</summary>
                            <div className="small">
                              <p>
                                <b>Contact:</b> {version.parsed.email || '—'} · {version.parsed.phone || '—'}
                              </p>
                              <p>
                                <b>Headline:</b> {version.parsed.headline || '—'}
                              </p>
                              <p>
                                <b>Skills:</b>{' '}
                                {version.parsed.skills.slice(0, 24).join(' · ') || 'none detected'}
                              </p>
                              {version.parsed.summary ? <p>{version.parsed.summary}</p> : null}
                              {version.parsed.warnings.length ? (
                                <ul className="list">
                                  {version.parsed.warnings.map((warning) => (
                                    <li key={warning}>{warning}</li>
                                  ))}
                                </ul>
                              ) : null}
                            </div>
                          </details>
                        </div>
                        <div className="actions">
                          {!version.isDefault ? (
                            <button
                              type="button"
                              className="btn secondary small"
                              onClick={() => activate(version.id)}
                              disabled={busy !== ''}
                            >
                              Activate
                            </button>
                          ) : null}
                          {version.hasFile ? (
                            <a
                              className="btn secondary small"
                              href={`/api/resumes/${version.id}/file`}
                              download
                            >
                              Download
                            </a>
                          ) : null}
                          <button
                            type="button"
                            className="btn secondary small"
                            onClick={() => startSync(version)}
                            disabled={busy !== ''}
                          >
                            Use for profile
                          </button>
                          <button
                            type="button"
                            className="btn secondary small"
                            onClick={() => startEdit(version.id)}
                            disabled={busy !== ''}
                          >
                            Edit text
                          </button>
                          <button
                            type="button"
                            className="btn ghost small"
                            onClick={() => remove(version.id)}
                            disabled={busy !== ''}
                          >
                            Delete
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>

                  {active ? (
                    <p className="hint" style={{ marginTop: '0.5rem' }}>
                      The active version is used when you tailor a resume for a job.
                    </p>
                  ) : null}
                </section>
              )
            })}
          </div>
        )}
      </section>

      {syncing ? (
        <section className="panel">
          <div className="panel-head">
            <h2>Copy resume details to your profile</h2>
            <span className="hint">check and correct before saving</span>
          </div>
          <form onSubmit={syncProfile} noValidate>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="sync-name">Full name</label>
                <input
                  id="sync-name"
                  type="text"
                  value={syncing.fullName}
                  onChange={(event) => setSyncing({ ...syncing, fullName: event.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="sync-email">Email</label>
                <input
                  id="sync-email"
                  type="email"
                  value={syncing.email}
                  onChange={(event) => setSyncing({ ...syncing, email: event.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="sync-phone">Phone</label>
                <input
                  id="sync-phone"
                  type="tel"
                  value={syncing.phone}
                  onChange={(event) => setSyncing({ ...syncing, phone: event.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="sync-headline">Headline</label>
                <input
                  id="sync-headline"
                  type="text"
                  value={syncing.headline}
                  onChange={(event) => setSyncing({ ...syncing, headline: event.target.value })}
                />
              </div>
              <div className="field wide">
                <label htmlFor="sync-summary">Summary</label>
                <textarea
                  id="sync-summary"
                  rows={5}
                  value={syncing.summary}
                  onChange={(event) => setSyncing({ ...syncing, summary: event.target.value })}
                />
                <span className="help">Blank fields are left as they are on your profile.</span>
              </div>
            </div>
            <div className="form-actions">
              <button type="submit" className="btn accent" disabled={busy === 'sync'}>
                {busy === 'sync' ? 'Saving…' : 'Save to profile'}
              </button>
              <button type="button" className="btn ghost" onClick={() => setSyncing(null)} disabled={busy === 'sync'}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {editing ? (
        <section className="panel">
          <div className="panel-head">
            <h2>Edit resume text</h2>
            <span className="hint">saving re-parses the text; the uploaded file is kept</span>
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
                {editing.content.length.toLocaleString()} characters. Contact details, sections and skills are
                re-read when you save.
              </span>
            </div>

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
            You have used all {limit} resume profiles on {plan}. Add a new version to an existing profile, or
            delete one to start another.
          </p>
        ) : null}

        <form onSubmit={create} noValidate>
          <div
            onDragOver={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragging(false)
              const dropped = event.dataTransfer.files?.[0] ?? null
              if (dropped) pickFile(dropped)
            }}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') inputRef.current?.click()
            }}
            style={{
              border: `2px dashed ${dragging ? 'var(--accent, #4f8cff)' : 'rgba(127,127,127,0.45)'}`,
              borderRadius: 12,
              padding: '1.5rem',
              textAlign: 'center',
              cursor: 'pointer',
              marginBottom: '1rem',
            }}
          >
            <strong>{file ? file.name : 'Drop a resume here or click to choose'}</strong>
            <div className="small muted">
              {file
                ? `${Math.round(file.size / 1024)} KB ready to parse`
                : 'Up to 5 MB. A scanned PDF with no text layer cannot be parsed.'}
            </div>
            <input
              ref={inputRef}
              id="resume-file"
              type="file"
              accept={ACCEPT}
              onChange={(event) => pickFile(event.target.files?.[0] ?? null)}
              style={{ display: 'none' }}
            />
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="resume-name">Name (optional for a file)</label>
              <input
                id="resume-name"
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Full stack — React, Node"
              />
            </div>

            <div className="field">
              <label htmlFor="resume-group">Add to</label>
              <select
                id="resume-group"
                value={targetGroup}
                onChange={(event) => setTargetGroup(event.target.value)}
              >
                <option value="">A new resume profile</option>
                {groups.map((group) => (
                  <option key={group.groupId} value={group.groupId}>
                    New version of {group.name}
                  </option>
                ))}
              </select>
              <span className="help">Versions share one plan slot; keep the history without upgrading.</span>
            </div>

            <div className="field wide">
              <label htmlFor="resume-text">Or paste the resume text</label>
              <textarea
                id="resume-text"
                rows={8}
                value={text}
                onChange={(event) => {
                  setText(event.target.value)
                  if (event.target.value) setFile(null)
                }}
                placeholder="Paste the full resume here if the file does not parse."
                disabled={Boolean(file)}
              />
            </div>
          </div>

          <label className="check" style={{ marginTop: '0.75rem' }}>
            <input
              type="checkbox"
              checked={makeActive}
              onChange={(event) => setMakeActive(event.target.checked)}
            />
            <span>Make this the active version for new applications.</span>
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
              disabled={busy === 'create' || (!file && text.trim().length < 40) || (!file && name.trim().length < 2)}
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
