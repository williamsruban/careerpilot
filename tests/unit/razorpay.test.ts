import { createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  createRazorpayOrder,
  paymentSignature,
  razorpayConfig,
  verifyPaymentSignature,
  verifyWebhookSignature,
} from '@/lib/billing/razorpay'
import {
  isFailedEvent,
  isPaidEvent,
  parseRazorpayWebhook,
} from '@/lib/billing/webhook'

describe('Razorpay configuration', () => {
  it('reports missing keys without throwing', () => {
    const config = razorpayConfig({})
    expect(config.configured).toBe(false)
    expect(config.error).toContain('not configured')
  })

  it('accepts Test Mode keys only', () => {
    const test = razorpayConfig({ keyId: 'rzp_test_abc', keySecret: 'secret' })
    expect(test.configured).toBe(true)
    expect(test.testMode).toBe(true)
    expect(test.error).toBeNull()

    const live = razorpayConfig({ keyId: 'rzp_live_abc', keySecret: 'secret' })
    expect(live.configured).toBe(true)
    expect(live.testMode).toBe(false)
    expect(live.error).toContain('Test Mode')
  })
})

describe('payment signatures', () => {
  const secret = 'test-key-secret'
  const orderId = 'order_ABC123'
  const paymentId = 'pay_XYZ987'

  it('builds the documented HMAC and verifies it', () => {
    const signature = paymentSignature(orderId, paymentId, secret)
    expect(signature).toMatch(/^[a-f0-9]{64}$/)
    expect(
      verifyPaymentSignature({ orderId, paymentId, signature, keySecret: secret }),
    ).toBe(true)
  })

  it('rejects a tampered order, payment or signature', () => {
    const signature = paymentSignature(orderId, paymentId, secret)
    expect(
      verifyPaymentSignature({
        orderId: 'order_OTHER',
        paymentId,
        signature,
        keySecret: secret,
      }),
    ).toBe(false)
    expect(
      verifyPaymentSignature({
        orderId,
        paymentId: 'pay_OTHER',
        signature,
        keySecret: secret,
      }),
    ).toBe(false)
    expect(
      verifyPaymentSignature({
        orderId,
        paymentId,
        signature: signature.replace(/.$/, '0'),
        keySecret: secret,
      }),
    ).toBe(false)
    expect(
      verifyPaymentSignature({ orderId, paymentId, signature: 'short', keySecret: secret }),
    ).toBe(false)
  })

  it('verifies the raw webhook body', () => {
    const body = JSON.stringify({ event: 'payment.captured' })
    const signature = createHmac('sha256', 'whsec').update(body).digest('hex')
    expect(
      verifyWebhookSignature({ rawBody: body, signature, webhookSecret: 'whsec' }),
    ).toBe(true)
    expect(
      verifyWebhookSignature({
        rawBody: body.replace('captured', 'failed'),
        signature,
        webhookSecret: 'whsec',
      }),
    ).toBe(false)
    expect(
      verifyWebhookSignature({ rawBody: body, signature, webhookSecret: '' }),
    ).toBe(false)
  })
})

describe('webhook payloads', () => {
  it('extracts ids from a payment event', () => {
    const raw = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: { entity: { id: 'pay_1', order_id: 'order_1' } },
      },
    })
    const parsed = parseRazorpayWebhook(raw, 'evt_header')
    expect(parsed).toMatchObject({
      eventId: 'evt_header',
      eventType: 'payment.captured',
      orderId: 'order_1',
      paymentId: 'pay_1',
    })
  })

  it('falls back to an order event and derives a stable event id', () => {
    const raw = JSON.stringify({
      event: 'order.paid',
      payload: { order: { entity: { id: 'order_2' } } },
    })
    const first = parseRazorpayWebhook(raw)
    const second = parseRazorpayWebhook(raw)
    expect(first.orderId).toBe('order_2')
    expect(first.paymentId).toBeNull()
    expect(first.eventId).toHaveLength(64)
    expect(second.eventId).toBe(first.eventId)
  })

  it('tolerates malformed JSON', () => {
    const parsed = parseRazorpayWebhook('not json')
    expect(parsed.eventType).toBe('unknown')
    expect(parsed.orderId).toBeNull()
  })

  it('classifies events', () => {
    expect(isPaidEvent('payment.captured')).toBe(true)
    expect(isPaidEvent('order.paid')).toBe(true)
    expect(isPaidEvent('payment.failed')).toBe(false)
    expect(isFailedEvent('payment.failed')).toBe(true)
  })
})

describe('order creation', () => {
  const config = razorpayConfig({ keyId: 'rzp_test_abc', keySecret: 'secret' })

  it('sends the server amount and basic auth, and returns the order', async () => {
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      expect(body.amount).toBe(19900)
      expect(body.currency).toBe('INR')
      expect(body.receipt).toBe('cp_test_1')
      expect(String((init.headers as Record<string, string>).authorization)).toMatch(/^Basic /)
      return new Response(
        JSON.stringify({
          id: 'order_1',
          amount: 19900,
          currency: 'INR',
          status: 'created',
          receipt: 'cp_test_1',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }) as unknown as typeof fetch

    const order = await createRazorpayOrder(
      {
        amount: 19900,
        currency: 'INR',
        receipt: 'cp_test_1',
        notes: { userId: 'u1' },
      },
      config,
      fetchImpl,
    )

    expect(order).toMatchObject({ id: 'order_1', amount: 19900, currency: 'INR' })
    expect(fetchImpl).toHaveBeenCalledOnce()
  })

  it('refuses a non-positive amount before calling the network', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch
    await expect(
      createRazorpayOrder(
        { amount: 0, currency: 'INR', receipt: 'r', notes: {} },
        config,
        fetchImpl,
      ),
    ).rejects.toMatchObject({ status: 400 })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('turns a provider rejection into a 502 without leaking the body', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"error":"bad key"}', { status: 401 })) as unknown as typeof fetch
    await expect(
      createRazorpayOrder(
        { amount: 19900, currency: 'INR', receipt: 'r', notes: {} },
        config,
        fetchImpl,
      ),
    ).rejects.toMatchObject({ status: 502 })
  })

  it('refuses to call Razorpay when the config is invalid', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch
    await expect(
      createRazorpayOrder(
        { amount: 19900, currency: 'INR', receipt: 'r', notes: {} },
        razorpayConfig({ keyId: 'rzp_live_x', keySecret: 's' }),
        fetchImpl,
      ),
    ).rejects.toMatchObject({ status: 503 })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
