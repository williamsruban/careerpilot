import { AdminNav } from '@/components/AdminNav'
import { Empty, PageHead } from '@/components/ui'
import { listAdminPayments } from '@/lib/admin/billing'
import { formatInr } from '@/lib/billing/plans'
import { getPrisma } from '@/lib/db'
import { requirePageAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export default async function AdminPaymentsPage() {
  await requirePageAdmin()
  const db = await getPrisma()
  const payments = await listAdminPayments(db)

  return (
    <>
      <AdminNav current="/admin/payments" superAdmin={false} />
      <PageHead kicker="Administration" title="Payments" sub="Captured Razorpay payments and their references. No card data is stored." />

      {payments.length === 0 ? (
        <Empty title="No payments yet.">A successful checkout creates one row here.</Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th className="num">Amount</th>
                <th>Status</th>
                <th>Reference</th>
                <th>Paid</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((payment) => (
                <tr key={payment.id}>
                  <td>
                    <strong>{payment.user.name}</strong>
                    <div className="small muted">{payment.user.email ?? payment.user.id}</div>
                  </td>
                  <td className="num">{formatInr(payment.amount)}</td>
                  <td>
                    <span className="chip" data-tone={payment.status === 'CAPTURED' ? 'go' : undefined}>
                      {payment.status.toLowerCase()}
                    </span>
                  </td>
                  <td className="small muted">{payment.providerPaymentId}</td>
                  <td className="small muted">
                    {new Date(payment.paidAt ?? payment.createdAt).toLocaleString('en-IN')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
