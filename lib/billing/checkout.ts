import { randomBytes } from 'node:crypto'
import type { Prisma, PrismaClient } from '@/generated/client'
import { HttpError } from '@/lib/http'
import {
  entitlementsFor,
  isPlanKey,
  planOffers,
  type BillingInterval,
  type PlanKey,
} from './plans'
import { ensureBaselineVersion } from './plan-versions'

/**
 * Server-side activation of a paid order.
 *
 * The browser's success callback and the Razorpay webhook both call this. The
 * `CheckoutOrder` row is the single source of plan, amount and ownership, and a
 * conditional status update claims it exactly once, so a double callback never
 * extends Pro twice.
 */

type Db = Prisma.TransactionClient

export interface ActivationInput {
  providerOrderId: string
  paymentId: string
  now?: Date
}

export interface ActivationResult {
  alreadyProcessed: boolean
  orderId: string
  userId: string
  plan: string
  interval: BillingInterval
  subscriptionId: string
  currentPeriodEnd: Date
  amount: number
}

const MONTH_MS = 30 * 24 * 60 * 60 * 1000

function addInterval(from: Date, interval: BillingInterval): Date {
  const next = new Date(from.getTime())
  if (interval === 'MONTH') next.setUTCMonth(next.getUTCMonth() + 1)
  else next.setUTCFullYear(next.getUTCFullYear() + 1)
  // Guard against month-end rollover (31 Jan + 1 month).
  if (next.getTime() <= from.getTime()) return new Date(from.getTime() + MONTH_MS)
  return next
}

async function ensurePlanRow(db: Db, plan: PlanKey, interval: BillingInterval) {
  const offer = planOffers().find((item) => item.plan === plan && item.interval === interval)
  if (!offer) throw new HttpError(500, 'That plan is not in the catalogue.')

  return db.plan.upsert({
    where: { key_interval: { key: plan, interval } },
    create: {
      key: plan,
      name: offer.name,
      interval,
      amount: offer.amount,
      currency: offer.currency,
      entitlementsJson: JSON.stringify(entitlementsFor(plan)),
    },
    update: {
      name: offer.name,
      amount: offer.amount,
      currency: offer.currency,
      entitlementsJson: JSON.stringify(entitlementsFor(plan)),
    },
  })
}

function invoiceNumber(orderId: string, at: Date): string {
  return `CP-${at.getUTCFullYear()}-${orderId.slice(-10).toUpperCase()}`
}

export async function activateCheckoutOrder(
  db: PrismaClient,
  input: ActivationInput,
): Promise<ActivationResult> {
  const now = input.now ?? new Date()
  if (!input.providerOrderId || !input.paymentId) {
    throw new HttpError(400, 'The payment callback is incomplete.')
  }

  return db.$transaction(async (tx) => {
    const order = await tx.checkoutOrder.findUnique({
      where: { providerOrderId: input.providerOrderId },
    })
    if (!order) throw new HttpError(404, 'Unknown payment order.')

    if (order.status === 'PAID') {
      const subscription = await tx.subscription.findFirst({
        where: { userId: order.userId },
        orderBy: { createdAt: 'desc' },
      })
      if (!subscription) throw new HttpError(409, 'The order is paid but has no subscription.')
      return {
        alreadyProcessed: true,
        orderId: order.id,
        userId: order.userId,
        plan: order.planKey,
        interval: order.interval as BillingInterval,
        subscriptionId: subscription.id,
        currentPeriodEnd: subscription.currentPeriodEnd ?? now,
        amount: order.amount,
      }
    }

    if (order.status !== 'CREATED') {
      throw new HttpError(409, 'This order can no longer be paid.')
    }

    // Claim the order exactly once.
    const claimed = await tx.checkoutOrder.updateMany({
      where: { id: order.id, status: 'CREATED' },
      data: { status: 'PAID', paymentId: input.paymentId },
    })
    if (claimed.count === 0) {
      const current = await tx.checkoutOrder.findUniqueOrThrow({ where: { id: order.id } })
      if (current.status !== 'PAID') throw new HttpError(409, 'This order can no longer be paid.')
      const subscription = await tx.subscription.findFirst({
        where: { userId: order.userId },
        orderBy: { createdAt: 'desc' },
      })
      return {
        alreadyProcessed: true,
        orderId: order.id,
        userId: order.userId,
        plan: order.planKey,
        interval: order.interval as BillingInterval,
        subscriptionId: subscription?.id ?? '',
        currentPeriodEnd: subscription?.currentPeriodEnd ?? now,
        amount: order.amount,
      }
    }

    if (!isPlanKey(order.planKey)) throw new HttpError(500, 'The order has an unknown plan.')
    const planKey = order.planKey
    const interval = order.interval as BillingInterval
    if (interval !== 'MONTH' && interval !== 'YEAR') {
      throw new HttpError(500, 'The order has an unknown interval.')
    }
    if (!Number.isInteger(order.amount) || order.amount <= 0) {
      throw new HttpError(500, 'The order has an invalid amount.')
    }

    const plan = await ensurePlanRow(tx, planKey, interval)

    // Pin the exact price/limits that were quoted for this order. An admin edit
    // after checkout must not change what this customer bought.
    const version = order.planVersionId
      ? await tx.planVersion.findUnique({ where: { id: order.planVersionId } })
      : await ensureBaselineVersion(tx as unknown as PrismaClient, plan.id)
    if (version && version.planId !== plan.id) {
      throw new HttpError(409, 'This order references an outdated plan version.')
    }

    const running = await tx.subscription.findFirst({
      where: {
        userId: order.userId,
        status: 'ACTIVE',
        plan: { key: 'PRO' },
        OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gt: now } }],
      },
      orderBy: { createdAt: 'desc' },
    })

    const base = running?.currentPeriodEnd && running.currentPeriodEnd > now ? running.currentPeriodEnd : now
    const periodEnd = addInterval(base, interval)

    const subscription = running
      ? await tx.subscription.update({
          where: { id: running.id },
          data: {
            planId: plan.id,
            planVersionId: version?.id ?? null,
            amountSnapshot: order.amount,
            status: 'ACTIVE',
            currentPeriodStart: running.currentPeriodStart ?? now,
            currentPeriodEnd: periodEnd,
            cancelAtPeriodEnd: false,
            cancelledAt: null,
            graceUntil: null,
            endedAt: null,
          },
        })
      : await tx.subscription.create({
          data: {
            userId: order.userId,
            planId: plan.id,
            planVersionId: version?.id ?? null,
            amountSnapshot: order.amount,
            status: 'ACTIVE',
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
          },
        })

    await tx.subscriptionEvent.create({
      data: {
        subscriptionId: subscription.id,
        userId: order.userId,
        kind: running ? 'RENEWED' : 'PURCHASED',
        detailJson: JSON.stringify({
          planVersion: version?.version ?? null,
          amount: order.amount,
          interval,
          periodEnd: periodEnd.toISOString(),
          orderId: order.id,
        }),
        createdAt: now,
      },
    })

    const existingPayment = await tx.payment.findUnique({
      where: { providerPaymentId: input.paymentId },
    })
    if (existingPayment && existingPayment.userId !== order.userId) {
      throw new HttpError(409, 'That payment belongs to another account.')
    }

    if (existingPayment) {
      await tx.payment.update({
        where: { id: existingPayment.id },
        data: {
          subscriptionId: subscription.id,
          status: 'CAPTURED',
          paidAt: existingPayment.paidAt ?? now,
          failureReason: null,
        },
      })
    } else {
      await tx.payment.create({
        data: {
          userId: order.userId,
          subscriptionId: subscription.id,
          providerPaymentId: input.paymentId,
          providerOrderId: order.providerOrderId,
          amount: order.amount,
          currency: order.currency,
          status: 'CAPTURED',
          paidAt: now,
        },
      })
    }

    const payment = await tx.payment.findUniqueOrThrow({
      where: { providerPaymentId: input.paymentId },
    })
    const invoice = await tx.invoice.findFirst({ where: { paymentId: payment.id } })
    if (!invoice) {
      await tx.invoice.create({
        data: {
          userId: order.userId,
          subscriptionId: subscription.id,
          paymentId: payment.id,
          number: invoiceNumber(order.id, now),
          amount: order.amount,
          currency: order.currency,
          status: 'PAID',
          paidAt: now,
        },
      })
    }

    return {
      alreadyProcessed: false,
      orderId: order.id,
      userId: order.userId,
      plan: planKey,
      interval,
      subscriptionId: subscription.id,
      currentPeriodEnd: periodEnd,
      amount: order.amount,
    }
  })
}

/** A failed payment leaves the order unusable and keeps the history. */
export async function markCheckoutFailed(
  db: PrismaClient,
  providerOrderId: string,
): Promise<boolean> {
  const changed = await db.checkoutOrder.updateMany({
    where: { providerOrderId, status: 'CREATED' },
    data: { status: 'FAILED' },
  })
  return changed.count > 0
}

export function newReceipt(userId: string, now = Date.now()): string {
  // Razorpay caps receipt at 40 characters.
  const tail = userId.replace(/[^a-zA-Z0-9]/g, '').slice(-8) || 'user'
  return `cp_${tail}_${now}_${randomBytes(3).toString('hex')}`.slice(0, 40)
}
