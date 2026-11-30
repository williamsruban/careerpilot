'use client'

import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'

export function JobCapture() {
  const router = useRouter()
  const formRef = useRef<HTMLFormElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [needsManual, setNeedsManual] = useState(false)
  const [message, setMessage] = useState('')

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')

    const data = new FormData(event.currentTarget)
    const payload = {
      url: String(data.get('url') ?? '').trim(),
      title: String(data.get('title') ?? '').trim() || undefined,
      company: String(data.get('company') ?? '').trim() || undefined,
      location: String(data.get('location') ?? '').trim() || undefined,
      description: String(data.get('description') ?? '').trim() || undefined,
    }

    try {
      const response = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const result = (await response.json().catch(() => ({}))) as {
        error?: string
        needsManual?: boolean
        duplicate?: boolean
        id?: string
      }

      if (!response.ok) {
        setError(result.error ?? 'Could not save that job.')
        setNeedsManual(Boolean(result.needsManual))
        return
      }

      setMessage(result.duplicate ? 'Already in your list — rescored it.' : 'Saved and scored.')
      formRef.current?.reset()
      router.refresh()
    } catch {
      setError('Could not reach the app.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form ref={formRef} onSubmit={submit} className="stack-tight">
      <div className="form-grid">
        <div className="field wide">
          <label htmlFor="url">Job link</label>
          <input id="url" name="url" type="url" placeholder="https://boards.greenhouse.io/acme/jobs/123456" required />
          <span className="help">
            Public pages with schema.org job data are read once, then never again. LinkedIn is not fetched — the
            extension sends what you can already see.
          </span>
        </div>

        <div className="field">
          <label htmlFor="title">Title</label>
          <input id="title" name="title" type="text" placeholder="Senior Full Stack Engineer" />
        </div>
        <div className="field">
          <label htmlFor="company">Company</label>
          <input id="company" name="company" type="text" placeholder="Kavery Logistics" />
        </div>
        <div className="field">
          <label htmlFor="location">Location</label>
          <input id="location" name="location" type="text" placeholder="Chennai, India" />
        </div>

        <div className="field wide">
          <label htmlFor="description">Paste the job description</label>
          <textarea
            id="description"
            name="description"
            rows={needsManual ? 6 : 3}
            placeholder="Only needed when the page cannot be read automatically — paste the text and the matcher will work from it."
          />
        </div>
      </div>

      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {needsManual ? (
        <p className="note warn">
          Fill in the title, company and location above, paste the description, then save again.
        </p>
      ) : null}
      {message ? <p className="note ok">{message}</p> : null}

      <div className="form-actions">
        <button type="submit" className="btn accent" disabled={busy}>
          {busy ? 'Reading…' : 'Save and score'}
        </button>
        <span className="small muted">Nothing is submitted anywhere. This only adds it to your own list.</span>
      </div>
    </form>
  )
}
