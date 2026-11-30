import { redirect } from 'next/navigation'
import { LoginForm } from '@/components/LoginForm'
import { currentSession } from '@/lib/http'

export const dynamic = 'force-dynamic'

export default async function LoginPage() {
  if (await currentSession()) redirect('/overview')

  return (
    <div className="login-shell">
      <div className="login-card">
        <h1>CareerPilot</h1>
        <p className="sub">Your job search, on one bench. Sign in to pick up where you left off.</p>
        <LoginForm />
      </div>
    </div>
  )
}
