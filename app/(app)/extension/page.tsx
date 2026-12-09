import Link from 'next/link'
import { ExtensionTokens } from '@/components/ExtensionTokens'
import { PageHead } from '@/components/ui'
import { activePlan } from '@/lib/billing/usage'
import { getPrisma } from '@/lib/db'
import { extensionManifest } from '@/lib/extension/archive'
import { canUseExtension } from '@/lib/extension/access'
import { listExtensionTokens } from '@/lib/extension-tokens'
import { requirePageUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

/**
 * The extension is part of Pro. Free accounts see what it does and where to
 * upgrade; Pro accounts get the download and the revocable device tokens.
 */
export default async function ExtensionPage() {
  const user = await requirePageUser()
  const db = await getPrisma()
  const plan = await activePlan(db, user.id)
  const allowed = canUseExtension(plan, user)

  let version = '1.1.0'
  try {
    version = extensionManifest().version
  } catch {
    // The archive itself will fail loudly if the source is missing.
  }

  const tokens = allowed ? await listExtensionTokens(db, user.id) : []

  return (
    <>
      <PageHead
        kicker={`Chrome extension · v${version}${allowed ? ' · included with Pro' : ' · Pro feature'}`}
        title="Browser extension"
        sub="Save a job from any careers page into CareerPilot, then fill application forms from your own answer vault. You review every field and you press submit."
      />

      {allowed ? (
        <div className="stack">
          <section className="panel">
            <div className="panel-head">
              <h2>Download and install</h2>
              <span className="chip" data-tone="go">
                Included with Pro
              </span>
            </div>

            <p className="muted">
              Download the archive from this site, unzip it once, and load the folder in Chrome.
              The extension updates when you deploy a new version here; there is no store account in
              between.
            </p>

            <div className="form-actions" style={{ marginTop: '0.9rem' }}>
              <a className="btn accent" href="/api/extension/download">
                Download extension (.zip)
              </a>
            </div>

            <ol className="install-steps">
              <li>
                <strong>Unzip the download.</strong>
                <span>Keep the folder somewhere permanent; Chrome loads it from that path.</span>
              </li>
              <li>
                <strong>Open Chrome extensions.</strong>
                <span>
                  Go to <code>chrome://extensions</code> and turn on <b>Developer mode</b>.
                </span>
              </li>
              <li>
                <strong>Load the folder.</strong>
                <span>
                  Choose <b>Load unpacked</b> and select the unzipped folder (the one containing{' '}
                  <code>manifest.json</code>).
                </span>
              </li>
              <li>
                <strong>Connect this browser.</strong>
                <span>
                  Create a device token below, then paste it into the extension popup. The token can
                  be revoked here without changing your password.
                </span>
              </li>
            </ol>

            <p className="note small">
              Chrome may show an “unpacked extension” notice in developer mode. That is expected for
              a site-hosted build.
            </p>
          </section>

          <ExtensionTokens initial={tokens} />
        </div>
      ) : (
        <div className="stack">
          <section className="panel">
            <div className="panel-head">
              <h2>Included with Pro</h2>
              <span className="chip" data-tone="quiet">
                Locked
              </span>
            </div>

            <p className="muted">
              Your plan is {plan}. The Chrome extension is a Pro feature: it captures postings the
              public site cannot see and fills forms with your saved answers.
            </p>

            <ul className="list">
              <li>
                <div className="what">
                  <strong>One-click job capture</strong>
                  <span>Save a posting from a careers page without copying the URL around.</span>
                </div>
              </li>
              <li>
                <div className="what">
                  <strong>Assisted autofill</strong>
                  <span>Fill name, contact details and answers from your vault; you still submit.</span>
                </div>
              </li>
              <li>
                <div className="what">
                  <strong>Revocable device tokens</strong>
                  <span>One token per browser, revoke a lost laptop without resetting your password.</span>
                </div>
              </li>
            </ul>

            <div className="form-actions" style={{ marginTop: '0.9rem' }}>
              <Link className="btn accent" href="/pricing">
                See Pro plans
              </Link>
              <Link className="btn ghost" href="/subscription">
                Your subscription
              </Link>
            </div>
          </section>
        </div>
      )}
    </>
  )
}
