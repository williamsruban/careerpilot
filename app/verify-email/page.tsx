import { redirect } from 'next/navigation'
import { ResendVerificationForm } from '@/components/ResendVerificationForm'
import { currentSession } from '@/lib/http'

export const dynamic = 'force-dynamic'

export default async function VerifyEmailPage() {
  if (await currentSession()) redirect('/overview')

  return (
    <div className="login-shell">
      <div className="login-card">
        <h1>Verify your email</h1>
        <p className="sub">
          Open the link in the verification email. Still waiting? Send a fresh one below.
        </p>
        <ResendVerificationForm />
      </div>
    </div>
  )
}
