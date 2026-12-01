import { redirect } from 'next/navigation'
import { RegisterForm } from '@/components/RegisterForm'
import { currentSession } from '@/lib/http'

export const dynamic = 'force-dynamic'

export default async function RegisterPage() {
  if (await currentSession()) redirect('/overview')

  return (
    <div className="login-shell">
      <div className="login-card">
        <h1>CareerPilot</h1>
        <p className="sub">
          Create an account. Your jobs, scores and applications stay separate from everyone else&apos;s.
        </p>
        <RegisterForm />
      </div>
    </div>
  )
}
