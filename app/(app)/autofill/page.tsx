import { AutofillSettings } from '@/components/AutofillSettings'
import { PageHead } from '@/components/ui'
import { getPrisma } from '@/lib/db'
import { requirePageUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export default async function AutofillPage() {
  const user = await requirePageUser()
  const db = await getPrisma()
  const [capSetting, rules] = await Promise.all([
    db.setting.findUnique({ where: { userId_key: { userId: user.id, key: 'autofill.dailyCap' } } }),
    db.autofillRule.findMany({ where: { userId: user.id }, orderBy: { host: 'asc' } }),
  ])

  const cap = Number(capSetting?.value ?? '20') || 20

  return (
    <>
      <PageHead
        kicker="Assisted, never automatic"
        title="Autofill"
        sub="You open the job, you choose to fill, you review every field, and you press submit. The tool does the typing in between."
      />

      <div className="stack">
        <div className="grid-2">
          <section className="panel">
            <div className="panel-head">
              <h2>A fill, step by step</h2>
            </div>
            <ol className="reasons">
              <li>You are on an application form you opened yourself.</li>
              <li>You click Fill in the extension, or run the CLI against that one URL.</li>
              <li>The page is read for labels, names and placeholders. Nothing leaves your machine.</li>
              <li>Values come from your answer vault. Anything empty is skipped, never guessed.</li>
              <li>You review the fields. The popup lists exactly what changed.</li>
              <li>You press submit. The tool has no code path that can click it.</li>
            </ol>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2>What it refuses</h2>
            </div>
            <ul className="reasons">
              <li>Navigating to a job, or queueing one to visit later.</li>
              <li>Clicking a button whose label reads submit, send, or apply.</li>
              <li>Reading your LinkedIn inbox, connections, or search results.</li>
              <li>Bulk runs, lists of URLs, or anything on a timer.</li>
              <li>Writing free-text answers such as “why this company”.</li>
              <li>Sending your answers to a server you did not configure.</li>
            </ul>
            <p className="note warn" style={{ marginTop: '0.8rem' }}>
              Most real applications land on Greenhouse, Lever, Workday, Ashby or SmartRecruiters. That is where this
              earns its keep. On LinkedIn, the same rules apply, and LinkedIn’s user agreement still governs what you do
              there.
            </p>
          </section>
        </div>

        <AutofillSettings
          cap={cap}
          rules={rules.map((rule) => ({
            id: rule.id,
            host: rule.host,
            enabled: rule.enabled,
            verified: rule.verified,
            fields: Object.keys(JSON.parse(rule.fieldMapJson || '{}') as Record<string, string>).length,
          }))}
        />

        <section className="panel">
          <div className="panel-head">
            <h2>Load the extension</h2>
            <span className="hint">about a minute, once</span>
          </div>
          <ol className="reasons">
            <li>Open chrome://extensions and turn on Developer mode.</li>
            <li>Choose Load unpacked and pick the <code>extension/</code> folder in this project.</li>
            <li>Pin the extension, then open the dashboard once so it learns your local URL.</li>
          </ol>
          <p className="small muted" style={{ marginTop: '0.6rem' }}>
            The extension only talks to <code>http://localhost:3000</code>. Change <code>API_BASE</code> in
            <code> extension/popup.js</code> if you run elsewhere.
          </p>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Or the command line</h2>
            <span className="hint">one URL per run</span>
          </div>
          <pre className="mono">{`# dry run: print the field plan, change nothing
npm run assist -- https://boards.greenhouse.io/acme/jobs/123

# fill, print a diff, leave the tab open for you to submit
npm run assist -- https://boards.greenhouse.io/acme/jobs/123 --fill`}</pre>
          <p className="small muted" style={{ marginTop: '0.6rem' }}>
            The CLI drives Chrome through agent-browser. If that is not installed it says so and points you back here
            rather than failing halfway through.
          </p>
        </section>
      </div>
    </>
  )
}
