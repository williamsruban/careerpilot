'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

export function ProfileForm({
  initial,
  links,
}: {
  initial: {
    fullName: string
    email: string
    phone: string
    city: string
    headline: string
    summary: string
  }
  links: Record<string, string>
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setNote('')
    setError('')

    const data = new FormData(event.currentTarget)
    const payload = {
      fullName: String(data.get('fullName') ?? ''),
      email: String(data.get('email') ?? ''),
      phone: String(data.get('phone') ?? ''),
      city: String(data.get('city') ?? ''),
      headline: String(data.get('headline') ?? ''),
      summary: String(data.get('summary') ?? ''),
      links: {
        linkedin: String(data.get('linkedin') ?? ''),
        github: String(data.get('github') ?? ''),
        portfolio: String(data.get('portfolio') ?? ''),
      },
    }

    try {
      const response = await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string }
        setError(body.error ?? 'Could not save.')
        return
      }
      setNote('Saved. New scores will use this.')
      router.refresh()
    } catch {
      setError('Could not reach the app.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="fullName">Full name</label>
          <input id="fullName" name="fullName" defaultValue={initial.fullName} />
        </div>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" name="email" type="email" defaultValue={initial.email} />
        </div>
        <div className="field">
          <label htmlFor="phone">Phone</label>
          <input id="phone" name="phone" defaultValue={initial.phone} />
        </div>
        <div className="field">
          <label htmlFor="city">City</label>
          <input id="city" name="city" defaultValue={initial.city} />
        </div>
        <div className="field wide">
          <label htmlFor="headline">Headline</label>
          <input id="headline" name="headline" defaultValue={initial.headline} placeholder="Full stack engineer — React, Node, Java, Laravel" />
        </div>
        <div className="field wide">
          <label htmlFor="summary">Summary</label>
          <textarea id="summary" name="summary" rows={6} defaultValue={initial.summary} />
          <span className="help">
            The matcher embeds this text when embeddings are on, and the letter engine quotes the first sentence.
          </span>
        </div>
        <div className="field">
          <label htmlFor="linkedin">LinkedIn</label>
          <input id="linkedin" name="linkedin" defaultValue={links.linkedin ?? ''} />
        </div>
        <div className="field">
          <label htmlFor="github">GitHub</label>
          <input id="github" name="github" defaultValue={links.github ?? ''} />
        </div>
        <div className="field">
          <label htmlFor="portfolio">Portfolio</label>
          <input id="portfolio" name="portfolio" defaultValue={links.portfolio ?? ''} />
        </div>
      </div>

      {error ? <p className="error">{error}</p> : null}
      {note ? <p className="note ok">{note}</p> : null}

      <div className="form-actions">
        <button type="submit" className="btn accent" disabled={busy}>
          {busy ? 'Saving…' : 'Save profile'}
        </button>
      </div>
    </form>
  )
}
