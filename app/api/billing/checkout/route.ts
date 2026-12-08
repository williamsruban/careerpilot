import { z } from 'zod'
import { newReceipt } from '@/lib/billing/checkout'
import { createRazorpayOrder, razorpayConfig } from '@/lib/billing/razorpay'
import { getPrisma } from '@/lib/db'
import { HttpError, handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { rateLimitDb } from '@/lib/rate-limit-store'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const schema = z.object({ planVersionId: z.string().trim().min(1).max(60) })

/**
 * Creates a Razorpay order for one immutable plan version. The browser sends
 * only the version id it displayed; the amount, currency and plan come from the
 * database. A disabled or superseded version is refused instead of silently
 * charging a different price, so consent to the shown amount is preserved.
 */
export async function POST(request: Request) {
  return handle(async () => {
    if (!isAllowedOrigin(request)) throw new HttpError(403, 'Origin not allowed.')
    const user = await requireUser()
    const parsed = schema.safeParse(await readJson<unknown>(request))
    if (!parsed.success) throw new HttpError(400, 'Choose a Pro plan.')

    const config = razorpayConfig()
    if (config.error) throw new HttpError(503, config.error)

    const db = await getPrisma()
    const version = await db.planVersion.findUnique({
      where: { id: parsed.data.planVersionId },
      include: { plan: true },
    })
    if (!version || !version.active || !version.plan.active || version.amount <= 0) {
      throw new HttpError(400, 'That price is no longer available. Refresh the plans page and choose again.')
    }

    const rate = await rateLimitDb(db, `billing-checkout:${user.id}`, 10, 60 * 60 * 1000)
    if (!rate.ok) {
      throw new HttpError(429, 'Too many checkout attempts. Try again later.')
    }

    const receipt = newReceipt(user.id)
    const order = await createRazorpayOrder(
      {
        amount: version.amount,
        currency: 'INR',
        receipt,
        notes: {
          userId: user.id,
          planKey: version.plan.key,
          interval: version.plan.interval,
          planVersionId: version.id,
        },
      },
      config,
    )

    await db.checkoutOrder.create({
      data: {
        userId: user.id,
        providerOrderId: order.id,
        receipt,
        planKey: version.plan.key,
        interval: version.plan.interval,
        planVersionId: version.id,
        amount: version.amount,
        currency: version.currency,
      },
    })

    const profile = await db.profile.findUnique({ where: { userId: user.id } })
    return json({
      keyId: config.keyId,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      name: 'CareerPilot AI',
      description:
        version.plan.interval === 'YEAR'
          ? `CareerPilot ${version.plan.name} - yearly`
          : `CareerPilot ${version.plan.name} - monthly`,
      prefill: {
        name: profile?.fullName || user.name || '',
        email: profile?.email || user.email || '',
      },
    })
  })
}
