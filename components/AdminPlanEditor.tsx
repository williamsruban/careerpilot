'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import type { AdminPlan } from '@/lib/admin/billing'

const NUMBER_FIELDS = [
  ['jobsPerDay', 'Job captures / day'],
  ['resumeProfiles', 'Resume profiles'],
  ['resumeMatchPerDay', 'Match analyses / day'],
  ['resumeTailoringPerMonth', 'Tailorings / month'],
  ['interviewPrepPerMonth', 'Interview packs / month'],
] as const

export function AdminPlanEditor({ plan }: { plan: AdminPlan }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [amount, setAmount] = useState(String(plan.latestAmount / 100))
  const [limits, setLimits] = useState<Record<string, string>>(
    Object.fromEntries(NUMBER_FIELDS.map(([key]) => [key, String(plan.entitlements[key])])),
  )
  const [analytics, setAnalytics] = useState(plan.entitlements.analytics)
  const [jobAlerts, setJobAlerts] = useState(plan.entitlements.jobAlerts)

  async function save() {
    setBusy(true)
    setError('')
    try {
      const entitlements = {
        ...Object.fromEntries(NUMBER_FIELDS.map(([key]) => [key, Number(limits[key])])),
        analytics,
        jobAlerts,
      }
      const response = await fetch(`/api/admin/billing/plans/${plan.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: Math.round(Number(amount) * 100), entitlements }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        setError(data.error ?? 'Could not save the plan.')
        return
      }
      setOpen(false)
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  async function toggleActive() {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`/api/admin/billing/plans/${plan.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ active: !plan.active }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        setError(data.error ?? 'Could not change the plan.')
        return
      }
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <div className="form-actions" style={{ marginTop: 0 }}>
        <button type="button" className="btn small" onClick={() => setOpen((value) => !value)}>
          {open ? 'Close' : 'New version'}
        </button>
        <button type="button" className="btn ghost small" onClick={toggleActive} disabled={busy}>
          {plan.active ? 'Disable' : 'Enable'}
        </button>
      </div>
      {error ? <p className="error small">{error}</p> : null}

      {open ? (
        <div className="stack" style={{ marginTop: '0.75rem' }}>
          <div className="field">
            <label htmlFor={`amount-${plan.id}`}>Price (₹) for {plan.interval.toLowerCase()} billing</label>
            <input id={`amount-${plan.id}`} type="number" min="0" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </div>
          <div className="grid-3">
            {NUMBER_FIELDS.map(([key, label]) => (
              <div className="field" key={key}>
                <label htmlFor={`${plan.id}-${key}`}>{label}</label>
                <input
                  id={`${plan.id}-${key}`}
                  type="number"
                  min="0"
                  value={limits[key]}
                  onChange={(event) => setLimits((current) => ({ ...current, [key]: event.target.value }))}
                />
              </div>
            ))}
            <div className="field">
              <label htmlFor={`${plan.id}-analytics`}>Analytics</label>
              <select id={`${plan.id}-analytics`} value={analytics} onChange={(event) => setAnalytics(event.target.value as 'basic' | 'advanced')}>
                <option value="basic">Basic</option>
                <option value="advanced">Advanced</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor={`${plan.id}-alerts`}>Job alerts</label>
              <select id={`${plan.id}-alerts`} value={jobAlerts} onChange={(event) => setJobAlerts(event.target.value as 'basic' | 'advanced')}>
                <option value="basic">Basic</option>
                <option value="advanced">Advanced</option>
              </select>
            </div>
          </div>
          <p className="hint">
            Saving appends version {plan.latestVersion + 1}. Existing subscribers keep their current price until they renew.
          </p>
          <button type="button" className="btn accent small" onClick={save} disabled={busy}>
            {busy ? 'Saving…' : 'Publish new version'}
          </button>
        </div>
      ) : null}
    </div>
  )
}
