import { z } from 'zod'
import { activateCheckoutOrder } from '@/lib/billing/checkout'
import { razorpayConfig, verifyPaymentSignature } from '@/lib/billing/razorpay'
import { getPrisma } from '@/lib/db'
import { HttpError, handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const schema = z.object({
  razorpay_order_id: z.string().min(1),
  razorpay_payment_id: z.string().min(1),
  razorpay_signature: z.string().min(1),
})

/**
 * Called by the browser after Checkout reports success. The signature proves
 * Razorpay created the payment; the order row proves this user owns it. Pro is
 * granted only after both checks.
 */
export async function POST(request: Request) {
  return handle(async () => {
    if (!isAllowedOrigin(request)) throw new HttpError(403, 'Origin not allowed.')
    const user = await requireUser()
    const parsed = schema.safeParse(await readJson<unknown>(request))
    if (!parsed.success) throw new HttpError(400, 'The payment callback is incomplete.')

    const config = razorpayConfig()
    if (!config.keySecret) throw new HttpError(503, 'Razorpay is not configured.')

    const db = await getPrisma()
    const order = await db.checkoutOrder.findUnique({
      where: { providerOrderId: parsed.data.razorpay_order_id },
    })
    // A cross-user order id answers like an unknown one.
    if (!order || order.userId !== user.id) throw new HttpError(404, 'Unknown payment order.')

    const valid = verifyPaymentSignature({
      orderId: parsed.data.razorpay_order_id,
      paymentId: parsed.data.razorpay_payment_id,
      signature: parsed.data.razorpay_signature,
      keySecret: config.keySecret,
    })
    if (!valid) throw new HttpError(400, 'Payment could not be verified.')

    const result = await activateCheckoutOrder(db, {
      providerOrderId: parsed.data.razorpay_order_id,
      paymentId: parsed.data.razorpay_payment_id,
    })

    return json({
      ok: true,
      alreadyProcessed: result.alreadyProcessed,
      plan: result.plan,
      interval: result.interval,
      currentPeriodEnd: result.currentPeriodEnd.toISOString(),
    })
  })
}
