import type { PrismaClient } from '@/generated/client'
import { HttpError } from '@/lib/http'

/**
 * Subscription lifecycle apart from checkout.
 *
 * Plans are one-time orders, so nothing here ever charges a card. A renewal is
 * a fresh checkout. These helpers only move a subscription between states and
 * record why:
 *
 *   ACTIVE ──period ends / payment fails──▶ PAST_DUE (grace) ──▶ EXPIRED
 *   ACTIVE ──user cancels─────────────────▶ CANCELLED at period end
 *
 * Grace keeps the entitlements of the paid period while the customer fixes a
 * failed payment. `expireDueSubscriptions` is idempotent and safe to run from a
 * cron job or on page load.
 */

/** Days of Pro access after a failed renewal before the account drops to Free. */
export const GRACE_DAYS = 3

const DAY_MS = 24 * 60 * 60 * 1000

export interface SubscriptionSummary {
  id: string
  planKey: string
  status: string
  currentPeriodStart: Date | null
  currentPeriodEnd: Date | null
  cancelAtPeriodEnd: boolean
  graceUntil: Date | null
  amountSnapshot: number | null
}

function addDays(from: Date, days: number): Date {
  return new Date(from.getTime() + days * DAY_MS)
}

async function event(
  db: PrismaClient,
  subscriptionId: string,
  userId: string,
  kind: string,
  detail: Record<string, unknown>,
  at: Date,
): Promise<void> {
  await db.subscriptionEvent.create({
    data: {
      subscriptionId,
      userId,
      kind,
      detailJson: JSON.stringify(detail),
      createdAt: at,
    },
  })
}

async function notify(
  db: Pick<PrismaClient, 'notification'>,
  userId: string,
  input: {
    kind: string
    title: string
    body: string
    href: string
    dedupeKey: string
  },
): Promise<void> {
  await db.notification.upsert({
    where: { userId_dedupeKey: { userId, dedupeKey: input.dedupeKey } },
    create: {
      userId,
      kind: input.kind,
      title: input.title,
      body: input.body,
      href: input.href,
      dedupeKey: input.dedupeKey,
    },
    update: {},
  })
}

/**
 * Cancel at the end of the paid period by default. `immediate` ends access now
 * and is only used by admin tooling; a customer cancel never loses time already
 * paid for.
 */
export async function cancelSubscription(
  db: PrismaClient,
  actorId: string,
  userId: string,
  options: { immediate?: boolean; now?: Date } = {},
): Promise<SubscriptionSummary> {
  const now = options.now ?? new Date()

  return db.$transaction(async (tx) => {
    const subscription = await tx.subscription.findFirst({
      where: {
        userId,
        status: { in: ['ACTIVE', 'PAST_DUE'] },
      },
      orderBy: { createdAt: 'desc' },
      include: { plan: true },
    })
    if (!subscription) throw new HttpError(404, 'There is no active subscription to cancel.')
    if (actorId !== userId) {
      const actor = await tx.user.findUnique({ where: { id: actorId }, select: { role: true } })
      if (!actor || (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN')) {
        throw new HttpError(403, 'Not allowed.')
      }
    }

    const immediate = options.immediate === true
    const updated = await tx.subscription.update({
      where: { id: subscription.id },
      data: immediate
        ? {
            status: 'CANCELLED',
            cancelAtPeriodEnd: false,
            cancelledAt: now,
            endedAt: now,
            graceUntil: null,
          }
        : {
            cancelAtPeriodEnd: true,
            cancelledAt: now,
          },
    })

    await event(
      tx as unknown as PrismaClient,
      subscription.id,
      userId,
      immediate ? 'CANCELLED_IMMEDIATELY' : 'CANCELLED_AT_PERIOD_END',
      {
        effectiveAt: (immediate ? now : subscription.currentPeriodEnd ?? now).toISOString(),
      },
      now,
    )
    await notify(tx, userId, {
      kind: 'billing.cancelled',
      title: immediate ? 'Subscription cancelled' : 'Subscription set to end',
      body: immediate
        ? 'Your plan has ended. You can start a new plan at any time.'
        : `You keep ${subscription.plan.name} until the end of the current period.`,
      href: '/subscription',
      dedupeKey: `subscription-cancelled:${subscription.id}`,
    })

    return {
      id: updated.id,
      planKey: subscription.plan.key,
      status: updated.status,
      currentPeriodStart: updated.currentPeriodStart,
      currentPeriodEnd: updated.currentPeriodEnd,
      cancelAtPeriodEnd: updated.cancelAtPeriodEnd,
      graceUntil: updated.graceUntil,
      amountSnapshot: updated.amountSnapshot,
    }
  })
}

/** A failed renewal keeps the current entitlements for a short grace window. */
export async function markSubscriptionPastDue(
  db: PrismaClient,
  subscriptionId: string,
  options: { now?: Date; reason?: string } = {},
): Promise<boolean> {
  const now = options.now ?? new Date()
  return db.$transaction(async (tx) => {
    const subscription = await tx.subscription.findUnique({ where: { id: subscriptionId } })
    if (!subscription || subscription.status !== 'ACTIVE') return false

    const graceUntil = subscription.currentPeriodEnd
      ? addDays(subscription.currentPeriodEnd > now ? subscription.currentPeriodEnd : now, GRACE_DAYS)
      : addDays(now, GRACE_DAYS)
    await tx.subscription.update({
      where: { id: subscription.id },
      data: { status: 'PAST_DUE', graceUntil },
    })
    await event(
      tx as unknown as PrismaClient,
      subscription.id,
      subscription.userId,
      'PAYMENT_FAILED',
      { graceUntil: graceUntil.toISOString(), reason: options.reason ?? 'renewal_failed' },
      now,
    )
    await notify(tx, subscription.userId, {
      kind: 'billing.payment_failed',
      title: 'Payment needs attention',
      body: `We could not collect the renewal. Your plan stays active until ${graceUntil.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}.`,
      href: '/subscription',
      dedupeKey: `subscription-past-due:${subscription.id}:${graceUntil.toISOString().slice(0, 10)}`,
    })
    return true
  })
}

/**
 * Drop subscriptions that have run out to EXPIRED. An active plan past its
 * period end and a PAST_DUE plan past its grace window both end here. The
 * conditional update makes a concurrent sweep harmless.
 */
export async function expireDueSubscriptions(
  db: PrismaClient,
  now = new Date(),
): Promise<number> {
  const due = await db.subscription.findMany({
    where: {
      OR: [
        {
          status: 'ACTIVE',
          currentPeriodEnd: { lte: now },
          cancelAtPeriodEnd: true,
        },
        {
          status: 'ACTIVE',
          currentPeriodEnd: { lte: now },
        },
        { status: 'PAST_DUE', graceUntil: { lte: now } },
      ],
    },
    select: { id: true, userId: true, status: true },
    take: 500,
  })

  let expired = 0
  for (const row of due) {
    const changed = await db.subscription.updateMany({
      where: { id: row.id, status: row.status },
      data: {
        status: 'EXPIRED',
        endedAt: now,
        graceUntil: null,
      },
    })
    if (changed.count === 0) continue
    expired += 1
    await event(db, row.id, row.userId, 'EXPIRED', { at: now.toISOString() }, now)
    await notify(db, row.userId, {
      kind: 'billing.expired',
      title: 'Your plan has ended',
      body: 'Renew any time to restore Pro features. Your data is kept.',
      href: '/pricing',
      dedupeKey: `subscription-expired:${row.id}`,
    })
  }
  return expired
}

/** The subscription row a user is looking at on the billing page. */
export async function currentSubscription(
  db: PrismaClient,
  userId: string,
): Promise<SubscriptionSummary | null> {
  const row = await db.subscription.findFirst({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    include: { plan: true },
  })
  if (!row) return null
  return {
    id: row.id,
    planKey: row.plan.key,
    status: row.status,
    currentPeriodStart: row.currentPeriodStart,
    currentPeriodEnd: row.currentPeriodEnd,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    graceUntil: row.graceUntil,
    amountSnapshot: row.amountSnapshot,
  }
}
