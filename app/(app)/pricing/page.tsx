import { UpgradeButton } from '@/components/UpgradeButton'
import { PageHead } from '@/components/ui'
import { activePlan } from '@/lib/billing/usage'
import { formatInr, type Entitlements } from '@/lib/billing/plans'
import { publicPlanOffers, type PublicOffer } from '@/lib/billing/plan-versions'
import { razorpayConfig } from '@/lib/billing/razorpay'
import { getPrisma } from '@/lib/db'
import { requirePageUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

function lines(entitlements: Entitlements): string[] {
  return [
    `${entitlements.jobsPerDay} job captures a day`,
    `${entitlements.resumeProfiles} resume profile${entitlements.resumeProfiles === 1 ? '' : 's'}`,
    `${entitlements.resumeMatchPerDay} match analyses a day`,
    `${entitlements.resumeTailoringPerMonth} resume tailorings a month`,
    `${entitlements.interviewPrepPerMonth} interview prep packs a month`,
    `${entitlements.jobAlerts === 'advanced' ? 'advanced' : 'basic'} in-app alerts`,
    `${entitlements.analytics === 'advanced' ? 'advanced' : 'basic'} insights`,
  ]
}

function OfferCard({
  offer,
  current,
  periodEnd,
  saving,
}: {
  offer: PublicOffer
  current: boolean
  periodEnd: string | null
  saving: number
}) {
  const pro = offer.planKey === 'PRO'
  return (
    <article className="panel plan-card" data-current={current ? 'true' : undefined}>
      <div className="panel-head">
        <h2>{offer.name}</h2>
        {current ? <span className="chip" data-tone="go">Current plan</span> : null}
      </div>

      <p className="plan-price">
        {offer.amount === 0 ? '₹0' : formatInr(offer.amount)}
        <span> {offer.amount === 0 ? 'forever' : offer.interval === 'YEAR' ? '/ year' : '/ month'}</span>
      </p>

      {offer.interval === 'YEAR' && saving > 0 ? (
        <p className="hint">Save {saving}% against monthly billing.</p>
      ) : null}

      <ul className="plan-list">
        {lines(offer.entitlements).map((line) => (
          <li key={line}>{line}</li>
        ))}
        {pro ? <li>Chrome extension with assisted autofill</li> : null}
      </ul>

      {offer.planKey === 'FREE' ? (
        <p className="muted small">{current ? 'You are on Free.' : 'Included with every account.'}</p>
      ) : offer.planVersionId ? (
        <div className="plan-action">
          <UpgradeButton
            planVersionId={offer.planVersionId}
            label={current ? 'Extend Pro' : pro ? `Choose ${offer.interval === 'YEAR' ? 'yearly' : 'monthly'}` : 'Choose'}
          />
          {current && periodEnd ? (
            <p className="muted small">Paid through {periodEnd}.</p>
          ) : null}
        </div>
      ) : (
        <p className="note warn small">Checkout opens after the plan catalogue is seeded.</p>
      )}
    </article>
  )
}

export default async function PricingPage() {
  const user = await requirePageUser()
  const db = await getPrisma()
  const [plan, subscription, offers] = await Promise.all([
    activePlan(db, user.id),
    db.subscription.findFirst({
      where: { userId: user.id, status: 'ACTIVE' },
      orderBy: { createdAt: 'desc' },
      select: { currentPeriodEnd: true },
    }),
    publicPlanOffers(db),
  ])

  const monthly = offers.find((offer) => offer.planKey === 'PRO' && offer.interval === 'MONTH')?.amount
  const yearly = offers.find((offer) => offer.planKey === 'PRO' && offer.interval === 'YEAR')?.amount
  const saving = monthly && yearly ? Math.max(0, Math.round((1 - yearly / (monthly * 12)) * 100)) : 0

  const config = razorpayConfig()
  const periodEnd = subscription?.currentPeriodEnd
    ? subscription.currentPeriodEnd.toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
    : null

  return (
    <>
      <PageHead
        kicker="Plans"
        title="Free or Pro"
        sub="Every plan has hard limits, not “unlimited”. Pro is bought through Razorpay Test Mode until go-live."
      />

      {config.error ? (
        <p className="note warn" style={{ marginBottom: '1rem' }}>
          {config.error} You can still browse the plans; checkout will start once Test Mode keys are
          set.
        </p>
      ) : null}

      <div className="grid-3 plan-grid">
        {offers.map((offer) => (
          <OfferCard
            key={offer.id}
            offer={offer}
            current={offer.planKey === plan}
            periodEnd={offer.planKey === 'PRO' ? periodEnd : null}
            saving={saving}
          />
        ))}
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2>How billing works</h2>
        </div>
        <ul className="list">
          <li>
            <div className="what">
              <strong>Server-side amounts</strong>
              <span>Prices come from lib/billing/plans.ts. The browser never sends an amount.</span>
            </div>
          </li>
          <li>
            <div className="what">
              <strong>Verified payment</strong>
              <span>
                Pro starts only after the Razorpay signature and the order owner are checked on the
                server. The webhook repeats the same activation idempotently.
              </span>
            </div>
          </li>
          <li>
            <div className="what">
              <strong>One-time orders</strong>
              <span>
                Monthly and yearly plans are one-time orders that grant the period. Renew or extend
                from this page; there is no silent auto-charge.
              </span>
            </div>
          </li>
          <li>
            <div className="what">
              <strong>Test Mode</strong>
              <span>
                Live Razorpay keys are refused by the server. No real money moves while this build is
                in Test Mode.
              </span>
            </div>
          </li>
        </ul>
      </section>
    </>
  )
}
