import { z } from 'zod'
import { newReceipt } from '@/lib/billing/checkout'
import { planOffers } from '@/lib/billing/plans'
import { ensureBaselineVersion, parseEntitlements } from '@/lib/billing/plan-versions'
import { createRazorpayOrder, razorpayConfig } from '@/lib/billing/razorpay'
import { getPrisma } from '@/lib/db'
import { HttpError, handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { rateLimitDb } from '@/lib/rate-limit-store'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const schema = z.object({ offerId: z.enum(['PRO_MONTHLY', 'PRO_YEARLY']) })

/**
 * Creates a Razorpay order for a Pro plan. The amount comes from the server
 * catalogue, never from the request. The response contains the public key id
 * only; the key secret stays on the server.
 */
export async function POST(request: Request) {
  return handle(async () => {
    if (!isAllowedOrigin(request)) throw new HttpError(403, 'Origin not allowed.')
    const user = await requireUser()
    const parsed = schema.safeParse(await readJson<unknown>(request))
    if (!parsed.success) throw new HttpError(400, 'Choose a Pro plan.')

    const offer = planOffers().find((item) => item.id === parsed.data.offerId)
    if (!offer || offer.plan === 'FREE') throw new HttpError(400, 'Choose a Pro plan.')

    const config = razorpayConfig()
    if (config.error) throw new HttpError(503, config.error)

    const db = await getPrisma()
    const rate = await rateLimitDb(db, `billing-checkout:${user.id}`, 10, 60 * 60 * 1000)
    if (!rate.ok) {
      throw new HttpError(429, 'Too many checkout attempts. Try again later.')
    }

    // The active version is the only price a new order may quote. A subscription
    // that already paid for a period keeps its own snapshot; a new checkout
    // deliberately opts into the current price.
    const plan = await db.plan.findUnique({
      where: { key_interval: { key: offer.plan, interval: offer.interval } },
    })
    const version = plan ? await ensureBaselineVersion(db, plan.id) : null
    const versionEntitlements = parseEntitlements(version?.entitlementsJson)
    const amount = version?.amount ?? offer.amount
    const entitlements = versionEntitlements ?? offer.entitlements

    const receipt = newReceipt(user.id)
    const order = await createRazorpayOrder(
      {
        amount,
        currency: 'INR',
        receipt,
        notes: {
          userId: user.id,
          planKey: offer.plan,
          interval: offer.interval,
          offerId: offer.id,
          planVersionId: version?.id ?? '',
        },
      },
      config,
    )

    await db.checkoutOrder.create({
      data: {
        userId: user.id,
        providerOrderId: order.id,
        receipt,
        planKey: offer.plan,
        interval: offer.interval,
        planVersionId: version?.id ?? null,
        amount,
        currency: 'INR',
      },
    })

    const profile = await db.profile.findUnique({ where: { userId: user.id } })
    return json({
      keyId: config.keyId,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      name: 'CareerPilot AI',
      description: offer.interval === 'YEAR' ? 'CareerPilot Pro - yearly' : 'CareerPilot Pro - monthly',
      prefill: {
        name: profile?.fullName || user.name || '',
        email: profile?.email || user.email || '',
      },
    })
  })
}
