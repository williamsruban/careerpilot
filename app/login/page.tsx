import { redirect } from 'next/navigation'
import { LoginForm } from '@/components/LoginForm'
import { currentSession } from '@/lib/http'

export const dynamic = 'force-dynamic'

/** Messages the email links redirect back with. */
function noticeFor(params: Record<string, string | string[] | undefined>): string {
  const first = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value

  if (first(params.verified) === '1') return 'Your email is verified. Sign in to continue.'
  if (first(params.verify) === 'invalid') {
    return 'That verification link is invalid or has expired. Request a new one below.'
  }
  if (first(params.verify) === 'rate') return 'Too many verification attempts. Try again shortly.'
  if (first(params.reset) === '1') return 'Your password is updated. Sign in with the new one.'
  return ''
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  if (await currentSession()) redirect('/overview')

  const notice = noticeFor(await searchParams)

  return (
    <div className="login-shell">
      <div className="login-card">
        <h1>CareerPilot</h1>
        <p className="sub">Your job search, on one bench. Sign in to pick up where you left off.</p>
        <LoginForm initialNotice={notice} />
      </div>
    </div>
  )
}
