'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

export function AdminJobCreator() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState({
    title: '',
    company: '',
    location: '',
    url: '',
    description: '',
    salaryNote: '',
    visibility: 'PUBLIC',
    featured: false,
    verified: true,
  })

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/admin/jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: form.title.trim(),
          company: form.company.trim(),
          location: form.location.trim() || undefined,
          url: form.url.trim() || undefined,
          description: form.description.trim() || undefined,
          salaryNote: form.salaryNote.trim() || undefined,
          visibility: form.visibility,
          featured: form.featured,
          verified: form.verified,
        }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        setError(data.error ?? 'Could not create the job.')
        return
      }
      setForm({ ...form, title: '', company: '', location: '', url: '', description: '', salaryNote: '' })
      setOpen(false)
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <div style={{ marginBottom: '1rem' }}>
        <button type="button" className="btn accent small" onClick={() => setOpen(true)}>
          New platform job
        </button>
      </div>
    )
  }

  return (
    <section className="panel" style={{ marginBottom: '1rem' }}>
      <div className="panel-head">
        <h2>New platform job</h2>
        <span className="hint">approved immediately · visible in Discover jobs</span>
      </div>
      <form onSubmit={submit} noValidate>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="admin-job-title">Title</label>
            <input
              id="admin-job-title"
              type="text"
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="admin-job-company">Company</label>
            <input
              id="admin-job-company"
              type="text"
              value={form.company}
              onChange={(event) => setForm({ ...form, company: event.target.value })}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="admin-job-location">Location</label>
            <input
              id="admin-job-location"
              type="text"
              value={form.location}
              onChange={(event) => setForm({ ...form, location: event.target.value })}
              placeholder="Bengaluru · Remote"
            />
          </div>
          <div className="field">
            <label htmlFor="admin-job-url">Posting URL</label>
            <input
              id="admin-job-url"
              type="url"
              value={form.url}
              onChange={(event) => setForm({ ...form, url: event.target.value })}
              placeholder="https://…"
            />
          </div>
          <div className="field">
            <label htmlFor="admin-job-salary">Salary note</label>
            <input
              id="admin-job-salary"
              type="text"
              value={form.salaryNote}
              onChange={(event) => setForm({ ...form, salaryNote: event.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="admin-job-visibility">Visibility</label>
            <select
              id="admin-job-visibility"
              value={form.visibility}
              onChange={(event) => setForm({ ...form, visibility: event.target.value })}
            >
              <option value="PUBLIC">Public</option>
              <option value="SHARED">Shared</option>
              <option value="PRIVATE">Private</option>
            </select>
          </div>
          <div className="field wide">
            <label htmlFor="admin-job-description">Description</label>
            <textarea
              id="admin-job-description"
              rows={6}
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </div>
        </div>
        <label className="check" style={{ marginTop: '0.75rem' }}>
          <input
            type="checkbox"
            checked={form.featured}
            onChange={(event) => setForm({ ...form, featured: event.target.checked })}
          />
          <span>Feature this job at the top of Discover.</span>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={form.verified}
            onChange={(event) => setForm({ ...form, verified: event.target.checked })}
          />
          <span>Mark as verified by CareerPilot.</span>
        </label>

        {error ? <p className="error small">{error}</p> : null}

        <div className="form-actions">
          <button
            type="submit"
            className="btn accent"
            disabled={busy || form.title.trim().length < 2 || !form.company.trim()}
          >
            {busy ? 'Creating…' : 'Create job'}
          </button>
          <button type="button" className="btn ghost" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </button>
        </div>
      </form>
    </section>
  )
}
