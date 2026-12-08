import { getPrisma } from '@/lib/db'
import { handle, json } from '@/lib/http'
import { listAdminPayments } from '@/lib/admin/billing'
import { requireAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export async function GET() {
  return handle(async () => {
    await requireAdmin()
    const db = await getPrisma()
    return json({ payments: await listAdminPayments(db) })
  })
}
