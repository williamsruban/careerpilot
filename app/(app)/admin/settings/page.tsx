import { AdminNav } from '@/components/AdminNav'
import { PageHead } from '@/components/ui'
import { razorpayConfig } from '@/lib/billing/razorpay'
import { isSuperAdmin } from '@/lib/roles'
import { requirePageSuperAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export default async function AdminSettingsPage() {
  const admin = await requirePageSuperAdmin()
  const razorpay = razorpayConfig()
  const resend = Boolean(process.env.RESEND_API_KEY?.trim())
  const mailFrom = process.env.MAIL_FROM?.trim() || 'onboarding@resend.dev'
  const driver = process.env.DB_DRIVER ?? 'sqlite'

  return (
    <>
      <AdminNav current="/admin/settings" superAdmin={isSuperAdmin(admin)} />
      <PageHead
        kicker="Super admin"
        title="Platform settings"
        sub="Read-only provider and deployment status. Secrets are never shown in the browser."
      />

      <div className="stack">
        <section className="panel">
          <div className="panel-head">
            <h2>Payments</h2>
            <span className="chip" data-tone={razorpay.error ? 'warn' : 'go'}>
              {razorpay.error ? 'needs attention' : 'ready'}
            </span>
          </div>
          <ul className="list">
            <li>
              <div className="what">
                <strong>Razorpay</strong>
                <span>{razorpay.error ?? `Test Mode ready, key ${razorpay.keyId.slice(0, 10)}…`}</span>
              </div>
            </li>
            <li>
              <div className="what">
                <strong>Webhook</strong>
                <span>{razorpay.webhookSecret ? 'Secret configured.' : 'Webhook secret missing; callbacks rely on verify only.'}</span>
              </div>
            </li>
          </ul>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Email</h2>
            <span className="chip" data-tone={resend ? 'go' : 'warn'}>
              {resend ? 'configured' : 'not configured'}
            </span>
          </div>
          <ul className="list">
            <li>
              <div className="what">
                <strong>Resend</strong>
                <span>{resend ? `Sending from ${mailFrom}.` : 'Set RESEND_API_KEY and MAIL_FROM to send verification mail.'}</span>
              </div>
            </li>
          </ul>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Database</h2>
          </div>
          <ul className="list">
            <li>
              <div className="what">
                <strong>Driver</strong>
                <span>{driver === 'libsql' ? 'Turso / libSQL' : 'Local SQLite'}</span>
              </div>
            </li>
            <li>
              <div className="what">
                <strong>Migrations</strong>
                <span>Run `npm run db:deploy` (local) or `npm run db:migrate:remote` against Turso.</span>
              </div>
            </li>
          </ul>
        </section>
      </div>
    </>
  )
}
