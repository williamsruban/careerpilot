import { randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaClient } from '@/generated/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { entitlementsFor } from '@/lib/billing/plans'
import {
  cancelSubscription,
  currentSubscription,
  expireDueSubscriptions,
  GRACE_DAYS,
  markSubscriptionPastDue,
} from '@/lib/billing/lifecycle'
import { entitlementsForUser } from '@/lib/billing/usage'

/**
 * Lifecycle rules that protect a customer: a cancellation keeps the paid
 * period, a failed renewal has a grace window, and the sweep is idempotent.
 */

const dbPath = join(tmpdir(), `careerpilot-lifecycle-${randomUUID()}.db`)
const adapter = new PrismaBetterSqlite3({ url: `file:${dbPath}` })
const db: PrismaClient = new PrismaClient({ adapter } as never)

const NOW = new Date('2026-12-02T12:00:00Z')
const LATER = new Date('2026-12-04T12:00:00Z')
const EVEN_LATER = new Date('2026-12-08T12:00:00Z')

const SCHEMA = [
  `CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL DEFAULT '',
    "email" TEXT,
    "role" TEXT NOT NULL DEFAULT 'USER',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "passwordHash" TEXT,
    "emailVerifiedAt" DATETIME,
    "sessionVersion" INTEGER NOT NULL DEFAULT 0,
    "termsAcceptedAt" DATETIME,
    "lastLoginAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
  )`,
  `CREATE TABLE "Plan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "interval" TEXT NOT NULL DEFAULT 'MONTH',
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "razorpayPlanId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "entitlementsJson" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
  )`,
  `CREATE UNIQUE INDEX "Plan_key_interval_key" ON "Plan"("key", "interval")`,
  `CREATE TABLE "PlanVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "planId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "entitlementsJson" TEXT NOT NULL DEFAULT '{}',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE "Subscription" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "planVersionId" TEXT,
    "amountSnapshot" INTEGER,
    "provider" TEXT NOT NULL DEFAULT 'razorpay',
    "providerSubscriptionId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "currentPeriodStart" DATETIME,
    "currentPeriodEnd" DATETIME,
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "cancelledAt" DATETIME,
    "graceUntil" DATETIME,
    "endedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
  )`,
  `CREATE TABLE "SubscriptionEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "subscriptionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "detailJson" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE "Notification" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "href" TEXT,
    "dedupeKey" TEXT,
    "readAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX "Notification_userId_dedupeKey_key" ON "Notification"("userId", "dedupeKey")`,
]

let planId = ''
let versionId = ''

beforeAll(async () => {
  for (const statement of SCHEMA) await db.$executeRawUnsafe(statement)
  const plan = await db.plan.create({
    data: {
      key: 'PRO',
      name: 'Pro',
      interval: 'MONTH',
      amount: 19_900,
      currency: 'INR',
      entitlementsJson: JSON.stringify(entitlementsFor('PRO')),
      updatedAt: NOW,
    },
  })
  planId = plan.id
  const version = await db.planVersion.create({
    data: {
      planId,
      version: 1,
      amount: 19_900,
      entitlementsJson: JSON.stringify({ ...entitlementsFor('PRO'), jobsPerDay: 120 }),
    },
  })
  versionId = version.id
})

beforeEach(async () => {
  await db.subscriptionEvent.deleteMany()
  await db.notification.deleteMany()
  await db.subscription.deleteMany()
  await db.user.deleteMany()
})

afterAll(async () => {
  await db.$disconnect()
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      unlinkSync(`${dbPath}${suffix}`)
    } catch {
      // Journal may not exist.
    }
  }
})

async function seedActive(periodEnd = new Date('2027-01-02T12:00:00Z')) {
  await db.user.create({ data: { id: 'buyer', name: 'Buyer', updatedAt: NOW } })
  return db.subscription.create({
    data: {
      userId: 'buyer',
      planId,
      planVersionId: versionId,
      amountSnapshot: 19_900,
      status: 'ACTIVE',
      currentPeriodStart: NOW,
      currentPeriodEnd: periodEnd,
      updatedAt: NOW,
    },
  })
}

describe('cancellation', () => {
  it('keeps the paid period unless the cancellation is immediate', async () => {
    const subscription = await seedActive()

    const result = await cancelSubscription(db, 'buyer', 'buyer', { now: LATER })
    expect(result.cancelAtPeriodEnd).toBe(true)
    expect(result.status).toBe('ACTIVE')

    const row = await db.subscription.findUniqueOrThrow({ where: { id: subscription.id } })
    expect(row.endedAt).toBeNull()

    const events = await db.subscriptionEvent.findMany({ where: { subscriptionId: subscription.id } })
    expect(events[0].kind).toBe('CANCELLED_AT_PERIOD_END')
  })

  it('ends access now when an admin cancels immediately', async () => {
    await db.user.create({ data: { id: 'admin', name: 'Admin', role: 'ADMIN', updatedAt: NOW } })
    const subscription = await seedActive()

    await cancelSubscription(db, 'admin', 'buyer', { immediate: true, now: LATER })
    const row = await db.subscription.findUniqueOrThrow({ where: { id: subscription.id } })
    expect(row.status).toBe('CANCELLED')
    expect(row.endedAt).toEqual(LATER)
  })

  it('rejects a customer cancelling someone else’s plan', async () => {
    await db.user.create({ data: { id: 'mallory', name: 'Mallory', updatedAt: NOW } })
    await seedActive()
    await expect(cancelSubscription(db, 'mallory', 'buyer', { now: LATER })).rejects.toMatchObject({
      status: 403,
    })
  })
})

describe('grace and expiry', () => {
  it('keeps Pro entitlements during the grace window and expires after it', async () => {
    await seedActive(new Date('2026-12-01T12:00:00Z'))

    expect(await markSubscriptionPastDue(db, (await currentSubscription(db, 'buyer'))!.id, { now: NOW })).toBe(true)

    const duringGrace = await entitlementsForUser(db, 'buyer', LATER)
    expect(duringGrace.plan).toBe('PRO')
    // The subscription's own snapshot wins over the built-in catalogue.
    expect(duringGrace.entitlements.jobsPerDay).toBe(120)

    const afterGrace = await entitlementsForUser(db, 'buyer', EVEN_LATER)
    expect(afterGrace.plan).toBe('FREE')
  })

  it('expires a due subscription once and records a single event', async () => {
    const subscription = await seedActive(new Date('2026-12-01T12:00:00Z'))
    await markSubscriptionPastDue(db, subscription.id, { now: NOW })

    const first = await expireDueSubscriptions(db, new Date('2026-12-12T12:00:00Z'))
    expect(first).toBe(1)

    const row = await db.subscription.findUniqueOrThrow({ where: { id: subscription.id } })
    expect(row.status).toBe('EXPIRED')

    const second = await expireDueSubscriptions(db, new Date('2026-12-13T12:00:00Z'))
    expect(second).toBe(0)

    const expiredEvents = await db.subscriptionEvent.count({
      where: { subscriptionId: subscription.id, kind: 'EXPIRED' },
    })
    expect(expiredEvents).toBe(1)
  })

  it('leaves an active paid period alone', async () => {
    await seedActive(new Date('2027-02-02T12:00:00Z'))
    expect(await expireDueSubscriptions(db, NOW)).toBe(0)
  })

  it('exposes the grace window length', () => {
    expect(GRACE_DAYS).toBeGreaterThan(0)
  })
})
