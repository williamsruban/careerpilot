'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

export interface TailorResumeOption {
  id: string
  name: string
  isDefault: boolean
}

export function TailorPanel({
  jobId,
  resumes,
  used,
  limit,
  plan,
}: {
  jobId: string
  resumes: TailorResumeOption[]
  used: number
  limit: number
  plan: string
}) {
  const router = useRouter()
  const defaultResume = resumes.find((resume) => resume.isDefault) ?? resumes[0]
  const [resumeId, setResumeId] = useState(defaultResume?.id ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{
    contentMd: string
    matched: string[]
    gaps: string[]
    suggestions: string[]
  } | null>(null)

  const atLimit = used >= limit

  async function tailor() {
    if (!resumeId) return
    setBusy(true)
    setError('')
    setResult(null)

    try {
      const response = await fetch(`/api/resumes/${resumeId}/tailor`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jobId }),
      })
      const data = (await response.json().catch(() => ({}))) as {
        error?: string
        contentMd?: string
        matched?: string[]
        gaps?: string[]
        suggestions?: string[]
      }
      if (!response.ok || !data.contentMd) {
        setError(data.error ?? 'Could not tailor this resume.')
        return
      }

      setResult({
        contentMd: data.contentMd,
        matched: data.matched ?? [],
        gaps: data.gaps ?? [],
        suggestions: data.suggestions ?? [],
      })
      router.refresh()
    } catch {
      setError('Could not reach the app. Is the server running?')
    } finally {
      setBusy(false)
    }
  }

  async function copy() {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result.contentMd)
    } catch {
      setError('The browser blocked the clipboard. Select the text and copy it manually.')
    }
  }

  if (resumes.length === 0) {
    return (
      <p className="muted small">
        Add a resume first on <Link href="/resumes">Resumes</Link>, then come back to tailor it for
        this job.
      </p>
    )
  }

  return (
    <div className="stack">
      <div className="form-grid">
        <div className="field">
          <label htmlFor="tailor-resume">Resume</label>
          <select
            id="tailor-resume"
            value={resumeId}
            onChange={(event) => setResumeId(event.target.value)}
            disabled={busy || atLimit}
          >
            {resumes.map((resume) => (
              <option key={resume.id} value={resume.id}>
                {resume.name}
                {resume.isDefault ? ' (default)' : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      <p className="note">
        {used} of {limit} tailorings used this month on {plan}. The result is assembled from your own
        text with a fixed template; nothing is invented.
      </p>

      {atLimit ? (
        <p className="note warn">You have used all {limit} tailorings on {plan} this month.</p>
      ) : null}

      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="actions">
        <button type="button" className="btn accent" onClick={tailor} disabled={busy || atLimit || !resumeId}>
          {busy ? 'Tailoring…' : 'Tailor for this job'}
        </button>
        <Link className="btn secondary small" href={`/interview?jobId=${jobId}`}>
          Prepare interview questions
        </Link>
      </div>

      {result ? (
        <div className="tailor-result">
          <div className="panel-head">
            <h3>Tailored copy</h3>
            <button type="button" className="btn ghost small" onClick={copy}>
              Copy Markdown
            </button>
          </div>
          {result.matched.length ? (
            <p className="small muted">Matched: {result.matched.join(' · ')}</p>
          ) : null}
          {result.gaps.length ? (
            <p className="small muted">Gaps: {result.gaps.join(' · ')}</p>
          ) : null}
          <pre className="resume-output">{result.contentMd}</pre>
          {result.suggestions.length ? (
            <ul className="small muted">
              {result.suggestions.map((suggestion) => (
                <li key={suggestion}>{suggestion}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
