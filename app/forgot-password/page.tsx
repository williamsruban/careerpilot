import { redirect } from 'next/navigation'
import { ForgotPasswordForm } from '@/components/ForgotPasswordForm'
import { currentSession } from '@/lib/http'

export const dynamic = 'force-dynamic'

export default async function ForgotPasswordPage() {
  if (await currentSession()) redirect('/overview')

  return (
    <div className="login-shell">
      <div className="login-card">
        <h1>Reset your password</h1>
        <p className="sub">
          Enter the address on the account. We send a single-use link that expires in an hour.
        </p>
        <ForgotPasswordForm />
      </div>
    </div>
  )
}
