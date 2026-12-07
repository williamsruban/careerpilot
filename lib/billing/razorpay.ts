import { createHmac, timingSafeEqual } from 'node:crypto'
import { HttpError } from '@/lib/http'
import { providerPlanCode, type BillingInterval, type PlanKey } from './plans'

/**
 * Razorpay Test Mode only.
 *
 * The keys are server-only. The browser receives just the public key id that
 * Checkout needs. Live keys are refused on purpose: the brief requires Test Mode
 * first, and a live charge must never happen by accidentally copying a key into
 * the wrong environment. Remove this guard deliberately when going live.
 */

const API_BASE = 'https://api.razorpay.com/v1'

export interface RazorpayEnv {
  keyId?: string
  keySecret?: string
  webhookSecret?: string
}

export interface RazorpayConfig {
  /** Both the key id and the secret are present. */
  configured: boolean
  /** The key id starts with `rzp_test_`. */
  testMode: boolean
  keyId: string
  keySecret: string
  webhookSecret: string
  /** A human-readable reason why checkout cannot start, or null. */
  error: string | null
}

export function razorpayConfig(
  env: RazorpayEnv = {
    keyId: process.env.RAZORPAY_KEY_ID,
    keySecret: process.env.RAZORPAY_KEY_SECRET,
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET,
  },
): RazorpayConfig {
  const keyId = env.keyId?.trim() ?? ''
  const keySecret = env.keySecret?.trim() ?? ''
  const webhookSecret = env.webhookSecret?.trim() ?? ''
  const configured = Boolean(keyId && keySecret)
  const testMode = keyId.startsWith('rzp_test_')

  let error: string | null = null
  if (!configured) {
    error = 'Razorpay is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to Test Mode keys.'
  } else if (!testMode) {
    error = 'Only Razorpay Test Mode keys are accepted. Use a key id that starts with rzp_test_.'
  }

  return { configured, testMode, keyId, keySecret, webhookSecret, error }
}

function hmacHex(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload).digest('hex')
}

/** Constant-time hex comparison that tolerates different lengths. */
function safeEqualHex(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(provided, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

/** The signature Razorpay returns after a successful Checkout payment. */
export function paymentSignature(orderId: string, paymentId: string, keySecret: string): string {
  return hmacHex(keySecret, `${orderId}|${paymentId}`)
}

export function verifyPaymentSignature(input: {
  orderId: string
  paymentId: string
  signature: string
  keySecret: string
}): boolean {
  if (!input.orderId || !input.paymentId || !input.signature || !input.keySecret) return false
  return safeEqualHex(
    paymentSignature(input.orderId, input.paymentId, input.keySecret),
    input.signature,
  )
}

/** Webhook signatures cover the exact raw request body. */
export function webhookSignature(rawBody: string, webhookSecret: string): string {
  return hmacHex(webhookSecret, rawBody)
}

export function verifyWebhookSignature(input: {
  rawBody: string
  signature: string
  webhookSecret: string
}): boolean {
  if (!input.signature || !input.webhookSecret) return false
  return safeEqualHex(
    webhookSignature(input.rawBody, input.webhookSecret),
    input.signature,
  )
}

export interface RazorpayOrder {
  id: string
  amount: number
  currency: string
  status: string
  receipt: string | null
}

export function planDescription(plan: PlanKey, interval: BillingInterval): string {
  return `${plan === 'PRO' ? 'Pro' : plan} ${providerPlanCode(plan, interval)}`
}

/**
 * Create a one-time order. The amount must already have been computed from
 * `lib/billing/plans.ts`; this function never reads a browser-supplied price.
 */
export async function createRazorpayOrder(
  input: {
    amount: number
    currency: 'INR'
    receipt: string
    notes: Record<string, string>
  },
  config: RazorpayConfig = razorpayConfig(),
  fetchImpl: typeof fetch = fetch,
): Promise<RazorpayOrder> {
  if (config.error) throw new HttpError(503, config.error)
  if (!Number.isInteger(input.amount) || input.amount <= 0) {
    throw new HttpError(400, 'Invalid order amount.')
  }

  const auth = Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64')
  let response: Response
  try {
    response = await fetchImpl(`${API_BASE}/orders`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${auth}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        amount: input.amount,
        currency: input.currency,
        receipt: input.receipt,
        notes: input.notes,
      }),
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new HttpError(502, 'Could not reach Razorpay. Try again in a moment.')
  }

  const data = (await response.json().catch(() => null)) as RazorpayOrder | null
  if (!response.ok || !data?.id) {
    // Never log the key or the full provider response.
    console.error('[careerpilot] Razorpay order rejected with status', response.status)
    throw new HttpError(502, 'Razorpay did not accept the order. Check the Test Mode keys.')
  }

  return {
    id: data.id,
    amount: data.amount,
    currency: data.currency,
    status: data.status,
    receipt: data.receipt ?? null,
  }
}
