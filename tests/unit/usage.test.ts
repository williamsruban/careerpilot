import { randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaClient } from '@/generated/client'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { HttpError } from '@/lib/http'
import {
  activePlan,
  getUsage,
  periodFor,
  reserve,
  withUsage,
  type MeteredFeature,
} from '@/lib/billing/usage'

/**
 * The usage meter is the only thing standing between a plan limit and an
 * unpaid request, so it is exercised against a real SQLite database rather
 * than a mock. Tables are created by hand to keep the test independent of the
 * Prisma CLI and of the developer's dev.db.
 */

const dbPath = join(tmpdir(), `careerpilot-usage-${randomUUID()}.db`)
const adapter = new PrismaBetterSqlite3({ url: `file:${dbPath}` })
const db: PrismaClient = new PrismaClient({ adapter } as never)

const SCHEMA = [
  `CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email" TEXT,
    "name" TEXT NOT NULL DEFAULT '',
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
  `CREATE UNIQUE INDEX "User_email_key" ON "User"("email")`,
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
  `CREATE UNIQUE INDEX "Subscription_providerSubscriptionId_key" ON "Subscription"("providerSubscriptionId")`,
  `CREATE TABLE "UsageTracking" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "featureKey" TEXT NOT NULL,
    "usagePeriod" TEXT NOT NULL,
    "usageCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL
  )`,
  `CREATE UNIQUE INDEX "UsageTracking_userId_featureKey_usagePeriod_key" ON "UsageTracking"("userId", "featureKey", "usagePeriod")`,
]

async function createUser(id: string) {
  await db.user.create({ data: { id, name: id } })
}

async function readCount(userId: string, feature: MeteredFeature, period: string) {
  const row = await db.usageTracking.findUnique({
    where: { userId_featureKey_usagePeriod: { userId, featureKey: feature, usagePeriod: period } },
  })
  return row?.usageCount ?? 0
}

beforeAll(async () => {
  for (const statement of SCHEMA) await db.$executeRawUnsafe(statement)
})

afterAll(async () => {
  await db.$disconnect()
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      unlinkSync(`${dbPath}${suffix}`)
    } catch {
      // The journal file may not exist; nothing to clean up.
    }
  }
})

describe('period boundaries', () => {
  it('uses the app timezone, not UTC', () => {
    // 18:30 UTC is midnight in Asia/Kolkata.
    expect(periodFor('day', new Date('2026-12-01T18:29:59Z'))).toBe('2026-12-01')
    expect(periodFor('day', new Date('2026-12-01T18:30:00Z'))).toBe('2026-12-02')
    expect(periodFor('month', new Date('2026-12-31T18:30:00Z'))).toBe('2027-01')
  })

  it('honours an explicit timezone', () => {
    expect(periodFor('day', new Date('2026-12-01T23:30:00Z'), 'UTC')).toBe('2026-12-01')
  })
})

describe('free plan enforcement', () => {
  it('allows ten job captures and rejects the eleventh with a 402 payload', async () => {
    await createUser('free-1')

    for (let index = 0; index < 10; index += 1) {
      const reservation = await reserve(db, 'free-1', 'jobs')
      expect(reservation.limit).toBe(10)
    }

    let caught: unknown
    try {
      await reserve(db, 'free-1', 'jobs')
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(HttpError)
    const error = caught as HttpError
    expect(error.status).toBe(402)
    expect(error.extra).toMatchObject({
      code: 'UPGRADE_REQUIRED',
      feature: 'jobs',
      plan: 'FREE',
      used: 10,
      limit: 10,
    })

    expect(await readCount('free-1', 'jobs', periodFor('day'))).toBe(10)
  })

  it('keeps counters separate per user', async () => {
    await createUser('free-a')
    await createUser('free-b')

    await reserve(db, 'free-a', 'jobs')
    await reserve(db, 'free-a', 'jobs')

    const a = await getUsage(db, 'free-a', 'jobs')
    const b = await getUsage(db, 'free-b', 'jobs')
    expect(a.used).toBe(2)
    expect(b.used).toBe(0)
    expect(b.remaining).toBe(10)
  })

  it('refunds a reservation when the operation fails', async () => {
    await createUser('free-fail')

    await expect(
      withUsage(db, 'free-fail', 'jobs', async () => {
        throw new Error('capture failed')
      }),
    ).rejects.toThrow('capture failed')

    const usage = await getUsage(db, 'free-fail', 'jobs')
    expect(usage.used).toBe(0)
  })

  it('does not run the operation at all once the limit is reached', async () => {
    await createUser('free-blocked')
    for (let index = 0; index < 10; index += 1) await reserve(db, 'free-blocked', 'jobs')

    const run = vi.fn(async () => 'should not happen')
    await expect(withUsage(db, 'free-blocked', 'jobs', run)).rejects.toBeInstanceOf(HttpError)
    expect(run).not.toHaveBeenCalled()
  })

  it('never exceeds the limit under concurrent reservations', async () => {
    await createUser('free-race')

    const results = await Promise.allSettled(
      Array.from({ length: 14 }, () => reserve(db, 'free-race', 'jobs')),
    )
    const allowed = results.filter((result) => result.status === 'fulfilled').length
    const rejected = results.filter(
      (result) => result.status === 'rejected' && (result.reason as HttpError).status === 402,
    ).length

    expect(allowed).toBe(10)
    expect(rejected).toBe(4)
    expect(await readCount('free-race', 'jobs', periodFor('day'))).toBe(10)
  })

  it('meters match analyses on their own counter', async () => {
    await createUser('free-match')
    await reserve(db, 'free-match', 'resume_match')

    expect((await getUsage(db, 'free-match', 'jobs')).used).toBe(0)
    expect((await getUsage(db, 'free-match', 'resume_match')).used).toBe(1)
  })
})

describe('paid plan entitlements', () => {
  it('raises the limit only while a subscription is active', async () => {
    await createUser('pro-user')
    const plan = await db.plan.create({
      data: {
        key: 'PRO',
        name: 'Pro',
        interval: 'MONTH',
        amount: 19_900,
        currency: 'INR',
      },
    })
    const subscription = await db.subscription.create({
      data: {
        userId: 'pro-user',
        planId: plan.id,
        status: 'ACTIVE',
        currentPeriodStart: new Date(Date.now() - 86_400_000),
        currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
      },
    })

    expect(await activePlan(db, 'pro-user')).toBe('PRO')
    const usage = await getUsage(db, 'pro-user', 'jobs')
    expect(usage.plan).toBe('PRO')
    expect(usage.limit).toBe(100)

    await db.subscription.update({
      where: { id: subscription.id },
      data: { currentPeriodEnd: new Date(Date.now() - 1000) },
    })

    expect(await activePlan(db, 'pro-user')).toBe('FREE')
    expect((await getUsage(db, 'pro-user', 'jobs')).limit).toBe(10)
  })

  it('treats a cancelled or failed subscription as free immediately', async () => {
    await createUser('lapsed-user')
    const plan = await db.plan.create({
      data: { key: 'PRO', name: 'Pro', interval: 'YEAR', amount: 199_900, currency: 'INR' },
    })
    await db.subscription.create({
      data: {
        userId: 'lapsed-user',
        planId: plan.id,
        status: 'CANCELLED',
        currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
      },
    })

    expect(await activePlan(db, 'lapsed-user')).toBe('FREE')
  })
})

describe('monthly meters', () => {
  it('meters resume tailoring per calendar month on Free', async () => {
    await createUser('tailor-free')

    expect((await getUsage(db, 'tailor-free', 'resume_tailoring')).window).toBe('month')
    expect((await getUsage(db, 'tailor-free', 'resume_tailoring')).limit).toBe(2)

    await reserve(db, 'tailor-free', 'resume_tailoring')
    await reserve(db, 'tailor-free', 'resume_tailoring')

    await expect(reserve(db, 'tailor-free', 'resume_tailoring')).rejects.toMatchObject({
      status: 402,
      extra: { feature: 'resume_tailoring', used: 2, limit: 2 },
    })
    expect(await readCount('tailor-free', 'resume_tailoring', periodFor('month'))).toBe(2)
  })

  it('meters interview packs on their own counter', async () => {
    await createUser('interview-free')

    for (let index = 0; index < 3; index += 1) await reserve(db, 'interview-free', 'interview_prep')

    await expect(reserve(db, 'interview-free', 'interview_prep')).rejects.toMatchObject({
      status: 402,
      extra: { feature: 'interview_prep', used: 3, limit: 3 },
    })

    // One exhausted counter does not block an unrelated feature.
    await expect(reserve(db, 'interview-free', 'resume_tailoring')).resolves.toBeTruthy()
    expect(await readCount('interview-free', 'resume_tailoring', periodFor('month'))).toBe(1)
  })

  it('raises monthly limits for an active Pro subscription', async () => {
    await createUser('monthly-pro')
    const plan = await db.plan.upsert({
      where: { key_interval: { key: 'PRO', interval: 'MONTH' } },
      update: {},
      create: { key: 'PRO', name: 'Pro', interval: 'MONTH', amount: 19_900, currency: 'INR' },
    })
    await db.subscription.create({
      data: {
        userId: 'monthly-pro',
        planId: plan.id,
        status: 'ACTIVE',
        currentPeriodStart: new Date(Date.now() - 86_400_000),
        currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
      },
    })

    expect((await getUsage(db, 'monthly-pro', 'resume_tailoring')).limit).toBe(50)
    expect((await getUsage(db, 'monthly-pro', 'interview_prep')).limit).toBe(50)
  })

  it('refunds a monthly reservation when the work fails', async () => {
    await createUser('tailor-fail')

    await expect(
      withUsage(db, 'tailor-fail', 'resume_tailoring', async () => {
        throw new Error('template failed')
      }),
    ).rejects.toThrow('template failed')

    expect((await getUsage(db, 'tailor-fail', 'resume_tailoring')).used).toBe(0)
  })
})
