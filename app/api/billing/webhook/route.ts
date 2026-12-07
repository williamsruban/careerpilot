import { activateCheckoutOrder, markCheckoutFailed } from '@/lib/billing/checkout'
import {
  isFailedEvent,
  isPaidEvent,
  markWebhookEvent,
  parseRazorpayWebhook,
  storeWebhookEvent,
  type WebhookState,
} from '@/lib/billing/webhook'
import { razorpayConfig, verifyWebhookSignature } from '@/lib/billing/razorpay'
import { getPrisma } from '@/lib/db'
import { handle, json } from '@/lib/http'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * Razorpay webhook receiver.
 *
 * The raw body is signed with `RAZORPAY_WEBHOOK_SECRET`. A delivery is recorded
 * before processing, so a provider retry of a finished event is acknowledged
 * without being applied twice. A failed event returns 500 so Razorpay retries;
 * the recorded FAILED row is retried instead of being treated as a duplicate.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const config = razorpayConfig()
    if (!config.webhookSecret) {
      return json({ error: 'Webhook secret is not configured.' }, { status: 503 })
    }

    const rawBody = await request.text()
    if (rawBody.length > 200_000) {
      return json({ error: 'Payload too large.' }, { status: 413 })
    }

    const signature = request.headers.get('x-razorpay-signature') ?? ''
    const valid = verifyWebhookSignature({
      rawBody,
      signature,
      webhookSecret: config.webhookSecret,
    })
    if (!valid) return json({ error: 'Invalid signature.' }, { status: 401 })

    const db = await getPrisma()
    const parsed = parseRazorpayWebhook(rawBody, request.headers.get('x-razorpay-event-id'))
    const stored = await storeWebhookEvent(db, {
      providerEventId: parsed.eventId,
      eventType: parsed.eventType,
      payloadJson: rawBody.slice(0, 20_000),
    })

    if (stored.duplicate) {
      return json({ ok: true, duplicate: true })
    }

    let state: WebhookState = 'IGNORED'
    try {
      if (isPaidEvent(parsed.eventType)) {
        if (!parsed.orderId || !parsed.paymentId) {
          throw new Error('Paid event without an order or payment id.')
        }

        const order = await db.checkoutOrder.findUnique({
          where: { providerOrderId: parsed.orderId },
        })
        if (order) {
          await activateCheckoutOrder(db, {
            providerOrderId: parsed.orderId,
            paymentId: parsed.paymentId,
          })
          state = 'PROCESSED'
        }
        // An unknown order is not ours; acknowledge so it is not retried.
      } else if (isFailedEvent(parsed.eventType)) {
        if (parsed.orderId) await markCheckoutFailed(db, parsed.orderId)
        state = 'PROCESSED'
      }

      await markWebhookEvent(db, stored.id, state)
      return json({ ok: true })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Webhook failed.'
      await markWebhookEvent(db, stored.id, 'FAILED', message)
      // Do not log the payload or the secret.
      console.error('[careerpilot] Razorpay webhook failed:', message)
      return json({ error: 'Webhook processing failed.' }, { status: 500 })
    }
  })
}
