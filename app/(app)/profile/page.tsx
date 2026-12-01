import { ProfileForm } from '@/components/ProfileForm'
import { Empty, PageHead } from '@/components/ui'
import { getPrisma } from '@/lib/db'
import { requirePageUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const FAMILY_LABEL: Record<string, string> = {
  FULLSTACK: 'Full stack',
  JAVA: 'Java',
  LARAVEL: 'Laravel',
}

export default async function ProfilePage() {
  const user = await requirePageUser()
  const db = await getPrisma()
  const [profile, searches] = await Promise.all([
    db.profile.findUnique({ where: { userId: user.id } }),
    db.searchProfile.findMany({ where: { userId: user.id, active: true }, orderBy: { createdAt: 'asc' } }),
  ])

  const links = profile ? (JSON.parse(profile.linksJson || '{}') as Record<string, string>) : {}

  return (
    <>
      <PageHead
        kicker="Who the matcher is measuring"
        title="Profile"
        sub="This is not a CV. It is the two paragraphs the matcher reads and the letter engine quotes, so keep it plain."
      />

      <section className="panel">
        <ProfileForm
          links={links}
          initial={{
            fullName: profile?.fullName ?? '',
            email: profile?.email ?? '',
            phone: profile?.phone ?? '',
            city: profile?.city ?? '',
            headline: profile?.headline ?? '',
            summary: profile?.summary ?? '',
          }}
        />
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>The searches it runs</h2>
          <span className="hint">one per family</span>
        </div>

        {searches.length === 0 ? (
          <Empty title="No saved searches.">
            Run <code>npm run db:seed</code> to create the three family searches, or add rows with Prisma Studio.
          </Empty>
        ) : (
          <ul className="list">
            {searches.map((search) => {
              const keywords = JSON.parse(search.keywordsJson || '[]') as string[]
              const locations = JSON.parse(search.locationsJson || '[]') as string[]
              return (
                <li key={search.id}>
                  <div className="what">
                    <strong>{search.name}</strong>
                    <span>
                      {keywords.slice(0, 6).join(' · ')}
                      {keywords.length > 6 ? ` · +${keywords.length - 6} more` : ''}
                    </span>
                    <span>
                      {locations.join(' · ')} · cut-off {search.minScore}
                    </span>
                  </div>
                  <span className="chip">{FAMILY_LABEL[search.roleFamily] ?? search.roleFamily}</span>
                </li>
              )
            })}
          </ul>
        )}

        <p className="note" style={{ marginTop: '0.8rem' }}>
          These rows live in <code>SearchProfile</code>. Edit them in <code>prisma/seed.ts</code> and re-seed, or use
          Prisma Studio (<code>npx prisma studio</code>) — the dashboard never rewrites your searches for you.
        </p>
      </section>
    </>
  )
}
