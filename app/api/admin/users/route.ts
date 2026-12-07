import { adminStats, isAccountRole, isAccountStatus, listAdminUsers } from '@/lib/admin'
import { getPrisma } from '@/lib/db'
import { handle, json } from '@/lib/http'
import { requireAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

/** Owner-only customer list. Never returns password hashes or tokens. */
export async function GET(request: Request) {
  return handle(async () => {
    await requireAdmin()
    const db = await getPrisma()
    const url = new URL(request.url)
    const status = url.searchParams.get('status')
    const role = url.searchParams.get('role')

    const [users, stats] = await Promise.all([
      listAdminUsers(db, {
        query: url.searchParams.get('q') ?? undefined,
        status: isAccountStatus(status) ? status : undefined,
        role: isAccountRole(role) ? role : undefined,
      }),
      adminStats(db),
    ])

    return json({ users, stats })
  })
}
