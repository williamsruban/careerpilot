import { AdminNav } from '@/components/AdminNav'
import { AdminUsers } from '@/components/AdminUsers'
import { PageHead } from '@/components/ui'
import { listAdminUsers } from '@/lib/admin'
import { getPrisma } from '@/lib/db'
import { isSuperAdmin } from '@/lib/roles'
import { requirePageAdmin } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export default async function AdminUsersPage() {
  const admin = await requirePageAdmin()
  const db = await getPrisma()
  const users = await listAdminUsers(db)

  return (
    <>
      <AdminNav current="/admin/users" superAdmin={isSuperAdmin(admin)} />
      <PageHead
        kicker="Administration"
        title="Users"
        sub="Accounts, roles and plans. Only a super admin can grant ADMIN or SUPER_ADMIN."
      />
      <AdminUsers users={users} />
    </>
  )
}
