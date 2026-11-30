/**
 * The dashboard is a one-person tool, so "today" means the owner's today, not
 * the server's. Vercel runs in UTC; without this an IST evening shows the
 * previous date on the overview.
 */
export const APP_TIME_ZONE = process.env.APP_TIMEZONE?.trim() || 'Asia/Kolkata'

export function todayLabel(now: Date = new Date(), timeZone: string = APP_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone,
  }).format(now)
}

export function relativeDays(date: Date | null | undefined, now = new Date()): string {
  if (!date) return 'no date'
  const diff = Math.round((now.getTime() - date.getTime()) / 86_400_000)
  if (diff <= 0) return 'today'
  if (diff === 1) return 'yesterday'
  if (diff < 7) return `${diff} days ago`
  if (diff < 30) return `${Math.floor(diff / 7)} wk ago`
  return `${Math.floor(diff / 30)} mo ago`
}

export function inDays(date: Date | null | undefined, now = new Date()): string {
  if (!date) return '—'
  const diff = Math.ceil((date.getTime() - now.getTime()) / 86_400_000)
  if (diff < 0) return `${Math.abs(diff)} d overdue`
  if (diff === 0) return 'today'
  if (diff === 1) return 'tomorrow'
  return `in ${diff} days`
}

export function shortDate(date: Date | null | undefined): string {
  if (!date) return '—'
  return date.toISOString().slice(0, 10)
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
}

export function titleCase(input: string): string {
  return input
    .toLowerCase()
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ')
}
