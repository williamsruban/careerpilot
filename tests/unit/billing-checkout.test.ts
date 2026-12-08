import { randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaClient } from '@/generated/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  activateCheckoutOrder,
  markCheckoutFailed,
  newReceipt,
} from '@/lib/billing/checkout'
import { activePlan } from '@/lib/billing/usage'

/**
 * Activation is exercised against real SQLite with the tables it touches. The
 * browser callback and the webhook share this code path, so the idempotency
 * rules here are the ones that protect a customer from being charged twice.
 */

const dbPath = join(tmpdir(), `careerpilot-billing-${randomUUID()}.db`)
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
    "name" TEXT NOT NULL DEFAULT '',
    "interval" TEXT NOT NULL DEFAULT 'MONTH',
    "amount" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "razorpayPlanId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "entitlementsJson" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
  )`,
  `CREATE UNIQUE INDEX "Plan_key_interval_key" ON "Plan"("key", "interval")`,
  `CREATE UNIQUE INDEX "Plan_razorpayPlanId_key" ON "Plan"("razorpayPlanId")`,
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
  `CREATE TABLE "Payment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'razorpay',
    "providerPaymentId" TEXT NOT NULL,
    "providerOrderId" TEXT,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" TEXT NOT NULL DEFAULT 'CREATED',
    "paymentMethod" TEXT,
    "failureReason" TEXT,
    "paidAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
  )`,
  `CREATE UNIQUE INDEX "Payment_providerPaymentId_key" ON "Payment"("providerPaymentId")`,
  `CREATE TABLE "Invoice" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "subscriptionId" TEXT,
    "paymentId" TEXT,
    "providerInvoiceId" TEXT,
    "number" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" TEXT NOT NULL DEFAULT 'ISSUED',
    "issuedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX "Invoice_number_key" ON "Invoice"("number")`,
  `CREATE UNIQUE INDEX "Invoice_providerInvoiceId_key" ON "Invoice"("providerInvoiceId")`,
  `CREATE TABLE "CheckoutOrder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'razorpay',
    "providerOrderId" TEXT NOT NULL,
    "receipt" TEXT NOT NULL,
    "planKey" TEXT NOT NULL,
    "interval" TEXT NOT NULL,
    "planVersionId" TEXT,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" TEXT NOT NULL DEFAULT 'CREATED',
    "paymentId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
  )`,
  `CREATE UNIQUE INDEX "CheckoutOrder_providerOrderId_key" ON "CheckoutOrder"("providerOrderId")`,
  `CREATE UNIQUE INDEX "CheckoutOrder_receipt_key" ON "CheckoutOrder"("receipt")`,
  `CREATE TABLE "SubscriptionEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "subscriptionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "detailJson" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
]

const NOW = new Date('2026-12-02T12:00:00Z')

let counter = 0
async function makeUser() {
  counter += 1
  return db.user.create({
    data: {
      id: `user-${counter}-${randomUUID().slice(0, 6)}`,
      email: `buyer${counter}@example.com`,
      name: `Buyer ${counter}`,
      role: 'USER',
      status: 'ACTIVE',
      updatedAt: NOW,
    },
  })
}

async function makeOrder(
  userId: string,
  overrides: Partial<{
    providerOrderId: string
    planKey: 'PRO'
    interval: 'MONTH' | 'YEAR'
    amount: number
    status: 'CREATED' | 'PAID' | 'FAILED' | 'EXPIRED'
  }> = {},
) {
  const providerOrderId = overrides.providerOrderId ?? `order_${randomUUID().slice(0, 8)}`
  return db.checkoutOrder.create({
    data: {
      userId,
      providerOrderId,
      receipt: `rcpt_${randomUUID().slice(0, 10)}`,
      planKey: overrides.planKey ?? 'PRO',
      interval: overrides.interval ?? 'MONTH',
      amount: overrides.amount ?? 19900,
      status: overrides.status ?? 'CREATED',
    },
  })
}

async function makeProPlan(interval: 'MONTH' | 'YEAR' = 'MONTH') {
  return db.plan.upsert({
    where: { key_interval: { key: 'PRO', interval } },
    create: {
      key: 'PRO',
      name: 'Pro',
      interval,
      amount: interval === 'MONTH' ? 19900 : 199900,
      updatedAt: NOW,
    },
    update: {},
  })
}

beforeAll(async () => {
  for (const statement of SCHEMA) await db.$executeRawUnsafe(statement)
})

beforeEach(async () => {
  await db.invoice.deleteMany()
  await db.payment.deleteMany()
  await db.checkoutOrder.deleteMany()
  await db.subscription.deleteMany()
  await db.plan.deleteMany()
  await db.user.deleteMany()
})

afterAll(async () => {
  await db.$disconnect()
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      unlinkSync(`${dbPath}${suffix}`)
    } catch {
      // Journal files may not exist.
    }
  }
})

describe('checkout activation', () => {
  it('grants Pro, records the payment and issues an invoice', async () => {
    const user = await makeUser()
    await makeOrder(user.id, { providerOrderId: 'order_ok' })

    const result = await activateCheckoutOrder(db, {
      providerOrderId: 'order_ok',
      paymentId: 'pay_ok',
      now: NOW,
    })

    expect(result.alreadyProcessed).toBe(false)
    expect(result.plan).toBe('PRO')
    expect(result.currentPeriodEnd.toISOString()).toBe('2027-01-02T12:00:00.000Z')
    expect(await activePlan(db, user.id, NOW)).toBe('PRO')

    const subscription = await db.subscription.findFirstOrThrow({ where: { userId: user.id } })
    expect(subscription.status).toBe('ACTIVE')
    expect(subscription.currentPeriodEnd?.toISOString()).toBe('2027-01-02T12:00:00.000Z')

    const payment = await db.payment.findUniqueOrThrow({
      where: { providerPaymentId: 'pay_ok' },
    })
    expect(payment).toMatchObject({ userId: user.id, amount: 19900, status: 'CAPTURED' })
    expect(payment.paidAt?.toISOString()).toBe(NOW.toISOString())

    const invoice = await db.invoice.findFirstOrThrow({ where: { userId: user.id } })
    expect(invoice).toMatchObject({ amount: 19900, status: 'PAID', paymentId: payment.id })
    expect(invoice.number).toMatch(/^CP-2026-/)

    const order = await db.checkoutOrder.findUniqueOrThrow({ where: { providerOrderId: 'order_ok' } })
    expect(order.status).toBe('PAID')
    expect(order.paymentId).toBe('pay_ok')
  })

  it('is idempotent when the browser and the webhook both report the same payment', async () => {
    const user = await makeUser()
    await makeOrder(user.id, { providerOrderId: 'order_twice' })

    await activateCheckoutOrder(db, {
      providerOrderId: 'order_twice',
      paymentId: 'pay_twice',
      now: NOW,
    })
    const second = await activateCheckoutOrder(db, {
      providerOrderId: 'order_twice',
      paymentId: 'pay_twice',
      now: NOW,
    })

    expect(second.alreadyProcessed).toBe(true)
    expect(await db.subscription.count({ where: { userId: user.id } })).toBe(1)
    expect(await db.payment.count({ where: { userId: user.id } })).toBe(1)
    expect(await db.invoice.count({ where: { userId: user.id } })).toBe(1)
    expect(second.currentPeriodEnd.toISOString()).toBe('2027-01-02T12:00:00.000Z')
  })

  it('extends an active Pro period instead of restarting it', async () => {
    const user = await makeUser()
    const plan = await makeProPlan('MONTH')
    await db.subscription.create({
      data: {
        userId: user.id,
        planId: plan.id,
        status: 'ACTIVE',
        currentPeriodStart: new Date('2026-11-01T00:00:00Z'),
        currentPeriodEnd: new Date('2027-03-01T00:00:00Z'),
      },
    })
    await makeOrder(user.id, { providerOrderId: 'order_extend' })

    const result = await activateCheckoutOrder(db, {
      providerOrderId: 'order_extend',
      paymentId: 'pay_extend',
      now: NOW,
    })

    expect(result.currentPeriodEnd.toISOString()).toBe('2027-04-01T00:00:00.000Z')
    expect(await db.subscription.count({ where: { userId: user.id } })).toBe(1)
  })

  it('starts from now when the old period has expired', async () => {
    const user = await makeUser()
    const plan = await makeProPlan('MONTH')
    await db.subscription.create({
      data: {
        userId: user.id,
        planId: plan.id,
        status: 'ACTIVE',
        currentPeriodStart: new Date('2026-01-01T00:00:00Z'),
        currentPeriodEnd: new Date('2026-02-01T00:00:00Z'),
      },
    })
    await makeOrder(user.id, { providerOrderId: 'order_expired' })

    const result = await activateCheckoutOrder(db, {
      providerOrderId: 'order_expired',
      paymentId: 'pay_expired',
      now: NOW,
    })

    expect(result.currentPeriodEnd.toISOString()).toBe('2027-01-02T12:00:00.000Z')
    expect(await activePlan(db, user.id, NOW)).toBe('PRO')
  })

  it('rejects an unknown order', async () => {
    await expect(
      activateCheckoutOrder(db, { providerOrderId: 'order_missing', paymentId: 'pay_x', now: NOW }),
    ).rejects.toMatchObject({ status: 404 })
  })

  it('rejects an order that already failed', async () => {
    const user = await makeUser()
    await makeOrder(user.id, { providerOrderId: 'order_failed', status: 'FAILED' })
    await expect(
      activateCheckoutOrder(db, { providerOrderId: 'order_failed', paymentId: 'pay_y', now: NOW }),
    ).rejects.toMatchObject({ status: 409 })
  })

  it('refuses a payment id that already belongs to another account', async () => {
    const alice = await makeUser()
    const mallory = await makeUser()
    await db.payment.create({
      data: {
        userId: mallory.id,
        providerPaymentId: 'pay_shared',
        amount: 19900,
        status: 'CAPTURED',
      },
    })
    await makeOrder(alice.id, { providerOrderId: 'order_shared' })

    await expect(
      activateCheckoutOrder(db, {
        providerOrderId: 'order_shared',
        paymentId: 'pay_shared',
        now: NOW,
      }),
    ).rejects.toMatchObject({ status: 409 })

    // The claim rolls back with the transaction.
    const order = await db.checkoutOrder.findUniqueOrThrow({
      where: { providerOrderId: 'order_shared' },
    })
    expect(order.status).toBe('CREATED')
    expect(await db.subscription.count({ where: { userId: alice.id } })).toBe(0)
  })

  it('grants a yearly period for an annual order', async () => {
    const user = await makeUser()
    await makeOrder(user.id, {
      providerOrderId: 'order_year',
      interval: 'YEAR',
      amount: 199900,
    })

    const result = await activateCheckoutOrder(db, {
      providerOrderId: 'order_year',
      paymentId: 'pay_year',
      now: NOW,
    })

    expect(result.currentPeriodEnd.toISOString()).toBe('2027-12-02T12:00:00.000Z')
  })
})

describe('failed payments', () => {
  it('marks a created order failed once', async () => {
    const user = await makeUser()
    await makeOrder(user.id, { providerOrderId: 'order_declined' })

    expect(await markCheckoutFailed(db, 'order_declined')).toBe(true)
    expect(await markCheckoutFailed(db, 'order_declined')).toBe(false)

    const order = await db.checkoutOrder.findUniqueOrThrow({
      where: { providerOrderId: 'order_declined' },
    })
    expect(order.status).toBe('FAILED')
    expect(await db.subscription.count({ where: { userId: user.id } })).toBe(0)
  })
})

describe('receipts', () => {
  it('are short, unique and filename-safe', () => {
    const first = newReceipt('cmx63cz2r0000i0u6ij1nr2ts', 1700000000000)
    const second = newReceipt('cmx63cz2r0000i0u6ij1nr2ts', 1700000000000)
    expect(first.length).toBeLessThanOrEqual(40)
    expect(first).not.toBe(second)
    expect(first).toMatch(/^[a-z0-9_]+$/)
  })
})
