import { ResetPasswordForm } from '@/components/ResetPasswordForm'

export const dynamic = 'force-dynamic'

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const raw = (await searchParams).token
  const token = Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '')

  return (
    <div className="login-shell">
      <div className="login-card">
        <h1>Choose a new password</h1>
        <p className="sub">Setting a new password signs out every device using the old one.</p>
        <ResetPasswordForm token={token} />
      </div>
    </div>
  )
}
