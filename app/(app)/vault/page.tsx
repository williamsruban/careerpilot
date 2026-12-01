import { VaultForm } from '@/components/VaultForm'
import { PageHead } from '@/components/ui'
import { getPrisma } from '@/lib/db'
import { requirePageUser } from '@/lib/tenancy'
import { VAULT_FIELDS } from '@/lib/vault'

export const dynamic = 'force-dynamic'

export default async function VaultPage() {
  const user = await requirePageUser()
  const db = await getPrisma()
  const profile = await db.profile.findUnique({ where: { userId: user.id } })
  const answers = profile ? (JSON.parse(profile.answersJson || '{}') as Record<string, string>) : {}

  const filled = VAULT_FIELDS.filter((field) => (answers[field.key] ?? '').trim().length > 0).length

  return (
    <>
      <PageHead
        kicker={`${filled} of ${VAULT_FIELDS.length} answers ready`}
        title="Answer vault"
        sub="Every application asks the same dozen questions. Answer them once here and the extension fills them in."
      />

      <section className="panel">
        <div className="panel-head">
          <h2>Your standing answers</h2>
          <span className="hint">plain text, no formatting</span>
        </div>
        <VaultForm initial={answers} />
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>What gets filled where</h2>
        </div>
        <ul className="list">
          <li>
            <div className="what">
              <strong>Name and contact</strong>
              <span>First name, last name, email, phone, city.</span>
            </div>
            <span className="chip">always</span>
          </li>
          <li>
            <div className="what">
              <strong>Links</strong>
              <span>LinkedIn, GitHub, portfolio — matched on label text such as “Website” or “Portfolio”.</span>
            </div>
            <span className="chip">always</span>
          </li>
          <li>
            <div className="what">
              <strong>Salary and notice</strong>
              <span>Current CTC, expected CTC, notice period. The extension never guesses these.</span>
            </div>
            <span className="chip" data-tone="warm">
              only if asked
            </span>
          </li>
          <li>
            <div className="what">
              <strong>Free-text questions</strong>
              <span>
                “Why do you want to work here” is never auto-filled. That one is yours to write, and the endpoint refuses
                to guess.
              </span>
            </div>
            <span className="chip" data-tone="active">
              manual
            </span>
          </li>
        </ul>
      </section>
    </>
  )
}
