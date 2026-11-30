'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

const NEXT_STEPS: { status: string; label: string }[] = [
  { status: 'PREPARING', label: 'Start preparing' },
  { status: 'READY', label: 'Mark ready to apply' },
  { status: 'APPLIED', label: 'Mark as applied' },
]

export function JobActions({
  jobId,
  applicationId,
  status,
  letter,
}: {
  jobId: string
  applicationId: string | null
  status: string | null
  letter: string | null
}) {
  const router = useRouter()
  const [busy, setBusy] = useState('')
  const [draft, setDraft] = useState(letter ?? '')
  const [note, setNote] = useState('')

  async function ensureApplication(): Promise<string> {
    if (applicationId) return applicationId
    const response = await fetch('/api/applications', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jobId, status: 'PREPARING' }),
    })
    const data = (await response.json()) as { id?: string; error?: string }
    if (!response.ok || !data.id) throw new Error(data.error ?? 'Could not start an application.')
    return data.id
  }

  async function patch(id: string, body: Record<string, unknown>) {
    const response = await fetch(`/api/applications/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      throw new Error(data.error ?? 'Could not save that.')
    }
  }

  async function setStatus(next: string) {
    setBusy(next)
    setNote('')
    try {
      const id = await ensureApplication()
      await patch(id, { status: next })
      setNote(`Moved to ${next.toLowerCase()}.`)
      router.refresh()
    } catch (error) {
      setNote((error as Error).message)
    } finally {
      setBusy('')
    }
  }

  async function draftLetter() {
    setBusy('letter')
    setNote('')
    try {
      const response = await fetch('/api/letters', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jobId }),
      })
      const data = (await response.json()) as { letter?: string; error?: string }
      if (!response.ok || !data.letter) throw new Error(data.error ?? 'Could not draft a letter.')
      setDraft(data.letter)
      const id = await ensureApplication()
      await patch(id, { coverLetterMd: data.letter })
      setNote('Drafted from your profile and saved. Edit it before you send anything.')
      router.refresh()
    } catch (error) {
      setNote((error as Error).message)
    } finally {
      setBusy('')
    }
  }

  async function saveLetter() {
    setBusy('save')
    setNote('')
    try {
      const id = await ensureApplication()
      await patch(id, { coverLetterMd: draft })
      setNote('Letter saved.')
      router.refresh()
    } catch (error) {
      setNote((error as Error).message)
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="stack-tight">
      <div className="actions">
        {NEXT_STEPS.map((step) => (
          <button
            key={step.status}
            type="button"
            className={status === step.status ? 'btn accent' : 'btn secondary'}
            onClick={() => setStatus(step.status)}
            disabled={busy !== ''}
          >
            {busy === step.status ? 'Saving…' : step.label}
          </button>
        ))}
        <button type="button" className="btn" onClick={draftLetter} disabled={busy !== ''}>
          {busy === 'letter' ? 'Drafting…' : draft ? 'Draft again' : 'Draft cover letter'}
        </button>
      </div>

      {note ? <p className="note">{note}</p> : null}

      {draft ? (
        <div className="field">
          <label htmlFor="letter">Cover letter</label>
          <textarea id="letter" value={draft} onChange={(event) => setDraft(event.target.value)} rows={12} />
          <div className="form-actions">
            <button type="button" className="btn secondary" onClick={saveLetter} disabled={busy !== ''}>
              {busy === 'save' ? 'Saving…' : 'Save edits'}
            </button>
            <span className="small muted">Assembled from your profile. Read it before you send it.</span>
          </div>
        </div>
      ) : null}
    </div>
  )
}
