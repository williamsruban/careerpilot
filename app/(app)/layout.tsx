import { redirect } from 'next/navigation'
import { ProfileMenu } from '@/components/ProfileMenu'
import { Rail } from '@/components/Rail'
import { unreadAlertCount } from '@/lib/alerts'
import { entitlementsForUser } from '@/lib/billing/usage'
import { getPrisma } from '@/lib/db'
import { currentSession } from '@/lib/http'
import { initials } from '@/lib/format'
import { isAdminRole } from '@/lib/roles'

export const dynamic = 'force-dynamic'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await currentSession()
  if (!session) redirect('/login')
  const userId = session.sub

  const db = await getPrisma()
  const [profile, jobCount, pipelineCount, dueCount, planEntitlements, account] = await Promise.all([
    db.profile.findUnique({ where: { userId } }),
    db.jobPosting.count({ where: { userId } }),
    db.application.count({
      where: {
        userId,
        status: { in: ['SAVED', 'SCORED', 'PREPARING', 'READY', 'APPLIED', 'SCREENING', 'INTERVIEW'] },
      },
    }),
    db.application.count({ where: { userId, nextActionAt: { lte: new Date() } } }),
    entitlementsForUser(db, userId),
    db.user.findUnique({ where: { id: userId }, select: { role: true, email: true } }),
  ])

  const alertCount = await unreadAlertCount(
    db,
    userId,
    planEntitlements.entitlements.jobAlerts === 'advanced',
  )

  const name = profile?.fullName?.trim() || 'You'

  return (
    <div className="shell">
      <Rail
        isAdmin={isAdminRole(account?.role)}
        counts={{ jobs: jobCount, pipeline: pipelineCount, overview: dueCount, alerts: alertCount }}
      />
      <main className="main">
        <div className="topbar">
          <ProfileMenu
            name={name}
            initials={initials(name) || 'Y'}
            email={account?.email ?? null}
          />
        </div>
        {children}
      </main>
    </div>
  )
}
