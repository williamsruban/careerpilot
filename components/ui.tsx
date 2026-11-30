import Link from 'next/link'
import { STAGE_LABEL, type Stage } from '@/lib/reminders'
import { band } from '@/lib/match'

export function PageHead({
  kicker,
  title,
  sub,
  children,
}: {
  kicker?: React.ReactNode
  title: string
  sub?: string
  children?: React.ReactNode
}) {
  return (
    <header className="page-head">
      <div>
        {kicker ? <div className="kicker">{kicker}</div> : null}
        <h1>{title}</h1>
        {sub ? <p className="sub">{sub}</p> : null}
      </div>
      {children ? <div className="actions">{children}</div> : null}
    </header>
  )
}

const TONE: Record<Stage, string> = {
  SAVED: 'quiet',
  SCORED: 'quiet',
  PREPARING: 'warm',
  READY: 'active',
  APPLIED: 'quiet',
  SCREENING: 'go',
  INTERVIEW: 'go',
  OFFER: 'go',
  REJECTED: 'quiet',
  WITHDRAWN: 'quiet',
}

export function StatusChip({ status }: { status: Stage | string }) {
  const stage = status as Stage
  const label = STAGE_LABEL[stage] ?? status
  return (
    <span className="chip" data-tone={TONE[stage] ?? 'quiet'}>
      <span className="dot" aria-hidden="true" />
      {label}
    </span>
  )
}

export function ScoreBadge({ score, showBand = true }: { score: number; showBand?: boolean }) {
  const b = band(score)
  return (
    <span className="score" data-band={b.tone}>
      <b>{score}</b>
      {showBand ? <i>{b.label}</i> : null}
    </span>
  )
}

export function RoleChip({ family }: { family: string | null }) {
  if (!family) return <span className="muted small">untagged</span>
  const label = family === 'FULLSTACK' ? 'Full stack' : family === 'JAVA' ? 'Java' : 'Laravel'
  return <span className="chip">{label}</span>
}

export function LinkButton({
  href,
  children,
  variant = 'secondary',
}: {
  href: string
  children: React.ReactNode
  variant?: 'primary' | 'secondary' | 'accent'
}) {
  const cls = variant === 'primary' ? 'btn' : variant === 'accent' ? 'btn accent' : 'btn secondary'
  return (
    <Link href={href} className={cls}>
      {children}
    </Link>
  )
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children}
    </div>
  )
}
