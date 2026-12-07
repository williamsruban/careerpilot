import { createHash } from 'node:crypto'
import type { PrismaClient } from '@/generated/client'

/**
 * Durable webhook inbox.
 *
 * Razorpay retries a delivery that does not return 2xx. The unique
 * (provider, providerEventId) row makes a successful event a no-op on retry,
 * while a FAILED row is allowed to try again. Nothing from the payload is
 * trusted until its signature has been checked by the caller.
 */

export type WebhookState = 'RECEIVED' | 'PROCESSED' | 'FAILED' | 'IGNORED'

export interface WebhookEventInput {
  providerEventId: string
  eventType: string
  payloadJson: string
}

export interface StoredWebhook {
  id: string
  duplicate: boolean
  retry: boolean
}

export async function storeWebhookEvent(
  db: PrismaClient,
  input: WebhookEventInput,
): Promise<StoredWebhook> {
  const existing = await db.webhookEvent.findUnique({
    where: {
      provider_providerEventId: {
        provider: 'razorpay',
        providerEventId: input.providerEventId,
      },
    },
  })

  if (existing) {
    const finished =
      existing.processingStatus === 'PROCESSED' || existing.processingStatus === 'IGNORED'
    return { id: existing.id, duplicate: finished, retry: !finished }
  }

  const created = await db.webhookEvent
    .create({
      data: {
        provider: 'razorpay',
        providerEventId: input.providerEventId,
        eventType: input.eventType,
        payloadJson: input.payloadJson,
        processingStatus: 'RECEIVED',
      },
    })
    .catch(async () => {
      // Another instance won the unique insert; read its row instead.
      const raced = await db.webhookEvent.findUnique({
        where: {
          provider_providerEventId: {
            provider: 'razorpay',
            providerEventId: input.providerEventId,
          },
        },
      })
      if (!raced) throw new Error('Could not record the webhook event.')
      return raced
    })

  const finished =
    created.processingStatus === 'PROCESSED' || created.processingStatus === 'IGNORED'
  return { id: created.id, duplicate: finished, retry: !finished }
}

export async function markWebhookEvent(
  db: PrismaClient,
  id: string,
  status: WebhookState,
  error?: string,
): Promise<void> {
  await db.webhookEvent.update({
    where: { id },
    data: {
      processingStatus: status,
      error: error?.slice(0, 500) ?? null,
      processedAt: status === 'PROCESSED' || status === 'IGNORED' ? new Date() : null,
    },
  })
}

export interface ParsedWebhook {
  eventId: string
  eventType: string
  orderId: string | null
  paymentId: string | null
}

/**
 * Reads only the ids needed for reconciliation. The full body is stored trimmed
 * by the caller; card data is never part of these events.
 */
export function parseRazorpayWebhook(rawBody: string, headerEventId?: string | null): ParsedWebhook {
  let body: unknown = null
  try {
    body = JSON.parse(rawBody)
  } catch {
    body = null
  }

  const root = (body ?? {}) as Record<string, unknown>
  const payload = (root.payload ?? {}) as Record<string, unknown>
  const payment = ((payload.payment ?? {}) as Record<string, unknown>).entity as
    | Record<string, unknown>
    | undefined
  const order = ((payload.order ?? {}) as Record<string, unknown>).entity as
    | Record<string, unknown>
    | undefined

  const orderId =
    (typeof payment?.order_id === 'string' && payment.order_id) ||
    (typeof order?.id === 'string' && order.id) ||
    null
  const paymentId = typeof payment?.id === 'string' ? payment.id : null
  const eventType = typeof root.event === 'string' ? root.event : 'unknown'

  return {
    eventId:
      headerEventId?.trim() ||
      createHash('sha256').update(rawBody).digest('hex'),
    eventType,
    orderId,
    paymentId,
  }
}

/** Events that mean money was captured and Pro should start or extend. */
export function isPaidEvent(eventType: string): boolean {
  return eventType === 'payment.captured' || eventType === 'order.paid'
}

export function isFailedEvent(eventType: string): boolean {
  return eventType === 'payment.failed'
}
