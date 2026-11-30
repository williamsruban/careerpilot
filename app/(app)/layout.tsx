import { redirect } from 'next/navigation'
import { Rail } from '@/components/Rail'
import { getPrisma } from '@/lib/db'
import { currentSession } from '@/lib/http'
import { initials } from '@/lib/format'

export const dynamic = 'force-dynamic'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await currentSession()
  if (!session) redirect('/login')

  const db = await getPrisma()
  const [profile, jobCount, pipelineCount, dueCount] = await Promise.all([
    db.profile.findUnique({ where: { id: 'owner' } }),
    db.jobPosting.count(),
    db.application.count({
      where: { status: { in: ['SAVED', 'SCORED', 'PREPARING', 'READY', 'APPLIED', 'SCREENING', 'INTERVIEW'] } },
    }),
    db.application.count({ where: { nextActionAt: { lte: new Date() } } }),
  ])

  const name = profile?.fullName?.trim() || 'You'

  return (
    <div className="shell">
      <Rail
        name={name}
        initials={initials(name) || 'Y'}
        counts={{ jobs: jobCount, pipeline: pipelineCount, overview: dueCount }}
      />
      <main className="main">{children}</main>
    </div>
  )
}
