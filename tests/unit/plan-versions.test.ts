import { randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaClient } from '@/generated/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { entitlementsFor } from '@/lib/billing/plans'
import {
  activeVersion,
  createPlanVersion,
  ensureBaselineVersion,
  entitlementsForSubscription,
  parseEntitlements,
  publicPlanOffers,
  validateEntitlements,
} from '@/lib/billing/plan-versions'

/**
 * Plan versioning is the promise that a price change cannot reprice a period a
 * customer already paid for. These tests use real SQLite so the transaction and
 * the notification rows are exercised, not mocked.
 */

const dbPath = join(tmpdir(), `careerpilot-versions-${randomUUID()}.db`)
const adapter = new PrismaBetterSqlite3({ url: `file:${dbPath}` })
const db: PrismaClient = new PrismaClient({ adapter } as never)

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
  `CREATE UNIQUE INDEX "PlanVersion_planId_version_key" ON "PlanVersion"("planId", "version")`,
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
const NOW = new Date('2026-12-02T12:00:00Z')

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

describe('entitlement snapshots', () => {
  it('parses a stored snapshot and rejects a malformed one', () => {
    expect(parseEntitlements(JSON.stringify(entitlementsFor('PRO')))).toMatchObject({ jobsPerDay: 100 })
    expect(parseEntitlements('not json')).toBeNull()
    expect(parseEntitlements('{"jobsPerDay":-1}')).toBeNull()
    expect(parseEntitlements(null)).toBeNull()
  })

  it('validates a candidate entitlements object', () => {
    expect(validateEntitlements(entitlementsFor('FREE'))).toMatchObject({ resumeProfiles: 1 })
    expect(() => validateEntitlements({ jobsPerDay: -1 })).toThrow()
  })

  it('falls back to the plan when a subscription has no version snapshot', () => {
    expect(entitlementsForSubscription('PRO', null)).toMatchObject({ jobsPerDay: 100 })
    expect(entitlementsForSubscription('UNKNOWN', null)).toMatchObject({ jobsPerDay: 10 })
  })
})

describe('plan versions', () => {
  it('creates version 1 only once', async () => {
    const first = await ensureBaselineVersion(db, planId)
    const second = await ensureBaselineVersion(db, planId)
    expect(first.id).toBe(second.id)
    expect(first.version).toBe(1)
  })

  it('appends a version, keeps one active, and notifies existing subscribers', async () => {
    const user = await db.user.create({ data: { id: 'subscriber', name: 'Sub', updatedAt: NOW } })
    const version = await db.planVersion.findFirstOrThrow({ where: { planId, version: 1 } })
    const subscription = await db.subscription.create({
      data: {
        userId: user.id,
        planId,
        planVersionId: version.id,
        amountSnapshot: 19_900,
        status: 'ACTIVE',
        currentPeriodStart: NOW,
        currentPeriodEnd: new Date('2027-01-02T12:00:00Z'),
        updatedAt: NOW,
      },
    })

    const result = await createPlanVersion(db, {
      planId,
      amount: 24_900,
      entitlements: { ...entitlementsFor('PRO'), jobsPerDay: 150 },
      note: 'Annual price review',
      actorId: 'owner',
    })

    expect(result.version.version).toBe(2)
    expect(result.subscribersNotified).toBe(1)

    const versions = await db.planVersion.findMany({ where: { planId }, orderBy: { version: 'asc' } })
    expect(versions.map((row) => row.version)).toEqual([1, 2])
    expect(versions.filter((row) => row.active).map((row) => row.version)).toEqual([2])

    // The already-paid period still points at the old snapshot.
    const reloaded = await db.subscription.findUniqueOrThrow({ where: { id: subscription.id } })
    expect(reloaded.planVersionId).toBe(version.id)
    expect(reloaded.amountSnapshot).toBe(19_900)

    const notice = await db.subscriptionEvent.findFirst({ where: { subscriptionId: subscription.id } })
    expect(notice?.kind).toBe('PLAN_NOTICE')

    const notification = await db.notification.findFirst({ where: { userId: user.id } })
    expect(notification?.kind).toBe('billing.plan_changed')
  })

  it('rejects an invalid amount without appending a version', async () => {
    const before = await db.planVersion.count({ where: { planId } })
    await expect(
      createPlanVersion(db, {
        planId,
        amount: -1,
        entitlements: entitlementsFor('PRO'),
        actorId: 'owner',
      }),
    ).rejects.toThrow()
    expect(await db.planVersion.count({ where: { planId } })).toBe(before)
  })

  it('quotes only the active version for a new checkout', async () => {
    const active = await activeVersion(db, planId)
    expect(active?.version).toBe(2)
    expect(active?.amount).toBe(24_900)

    const versions = await db.planVersion.findMany({ where: { planId }, orderBy: { version: 'asc' } })
    await db.planVersion.update({ where: { id: versions[1].id }, data: { active: false } })
    expect(await activeVersion(db, planId)).toBeNull()
    await db.planVersion.update({ where: { id: versions[1].id }, data: { active: true } })
  })

  it('lists only the active paid version as a public offer', async () => {
    const offers = await publicPlanOffers(db)
    expect(offers[0].planKey).toBe('FREE')
    const pro = offers.find((offer) => offer.planKey === 'PRO')
    expect(pro?.amount).toBe(24_900)
    expect(pro?.entitlements.jobsPerDay).toBe(150)
  })
})
