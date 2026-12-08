import { randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaClient } from '@/generated/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { listAdminUsers, setUserRole, setUserStatus, adminStats } from '@/lib/admin'
import { listAudit } from '@/lib/audit'

/**
 * Admin rules are exercised against real SQLite. Only the columns the service
 * reads are created; this keeps the test independent of dev.db and the CLI.
 */

const dbPath = join(tmpdir(), `careerpilot-admin-${randomUUID()}.db`)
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
  `CREATE TABLE "JobPosting" ("id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL DEFAULT 'owner')`,
  `CREATE TABLE "Application" ("id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL DEFAULT 'owner')`,
  `CREATE TABLE "ResumeVariant" ("id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL DEFAULT 'owner')`,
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
  `CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "actorId" TEXT,
    "targetId" TEXT,
    "action" TEXT NOT NULL,
    "detailJson" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
]

let counter = 0
async function makeUser(overrides: Partial<{ role: 'USER' | 'ADMIN'; status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED'; id: string; name: string }> = {}) {
  counter += 1
  return db.user.create({
    data: {
      id: overrides.id ?? `user-${counter}`,
      email: `person${counter}-${randomUUID().slice(0, 8)}@example.com`,
      name: overrides.name ?? `Person ${counter}`,
      role: overrides.role ?? 'USER',
      status: overrides.status ?? 'ACTIVE',
      updatedAt: new Date(),
    },
  })
}

beforeAll(async () => {
  for (const statement of SCHEMA) await db.$executeRawUnsafe(statement)
})

beforeEach(async () => {
  await db.auditLog.deleteMany()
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

describe('admin authorization', () => {
  it('rejects a customer actor even when the target exists', async () => {
    const customer = await makeUser()
    const target = await makeUser()

    await expect(setUserStatus(db, customer.id, target.id, 'SUSPENDED')).rejects.toMatchObject({
      status: 403,
    })
    await expect(setUserRole(db, customer.id, target.id, 'ADMIN')).rejects.toMatchObject({
      status: 403,
    })
  })

  it('requires an existing target', async () => {
    const admin = await makeUser({ role: 'ADMIN' })
    await expect(setUserStatus(db, admin.id, 'missing', 'SUSPENDED')).rejects.toMatchObject({
      status: 404,
    })
  })

  it('never lets an admin change their own status or role', async () => {
    const admin = await makeUser({ role: 'ADMIN' })
    await expect(setUserStatus(db, admin.id, admin.id, 'SUSPENDED')).rejects.toMatchObject({
      status: 400,
    })
    await expect(setUserRole(db, admin.id, admin.id, 'USER')).rejects.toMatchObject({ status: 400 })
  })

  it('protects the owner account from status and role changes', async () => {
    const owner = await makeUser({ id: 'owner', role: 'ADMIN' })
    const admin = await makeUser({ role: 'ADMIN' })

    await expect(setUserStatus(db, admin.id, owner.id, 'SUSPENDED')).rejects.toMatchObject({
      status: 409,
    })
    await expect(setUserRole(db, admin.id, owner.id, 'USER')).rejects.toMatchObject({ status: 409 })
  })
})

describe('status changes', () => {
  it('suspends an account, revokes its sessions and writes an audit entry', async () => {
    const admin = await makeUser({ role: 'ADMIN' })
    const target = await makeUser()
    const before = target.sessionVersion

    const updated = await setUserStatus(db, admin.id, target.id, 'SUSPENDED')
    expect(updated.status).toBe('SUSPENDED')

    const row = await db.user.findUniqueOrThrow({ where: { id: target.id } })
    expect(row.status).toBe('SUSPENDED')
    expect(row.sessionVersion).toBe(before + 1)

    const audit = await listAudit(db)
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({
      action: 'user.status_changed',
      detail: { from: 'ACTIVE', to: 'SUSPENDED' },
    })
    expect(audit[0].actor?.id).toBe(admin.id)
    expect(audit[0].target?.id).toBe(target.id)
  })

  it('bumps the session version again when reactivating', async () => {
    const admin = await makeUser({ role: 'ADMIN' })
    const target = await makeUser()

    await setUserStatus(db, admin.id, target.id, 'SUSPENDED')
    const afterSuspend = (await db.user.findUniqueOrThrow({ where: { id: target.id } }))
      .sessionVersion

    await setUserStatus(db, admin.id, target.id, 'ACTIVE')
    const afterReactivate = (await db.user.findUniqueOrThrow({ where: { id: target.id } }))
      .sessionVersion

    expect(afterReactivate).toBe(afterSuspend + 1)
  })

  it('does not write audit noise for a no-op status change', async () => {
    const admin = await makeUser({ role: 'ADMIN' })
    const target = await makeUser()

    await setUserStatus(db, admin.id, target.id, 'ACTIVE')
    expect(await db.auditLog.count()).toBe(0)
  })
})

describe('role changes', () => {
  it('promotes a customer and records who did it', async () => {
    const admin = await makeUser({ role: 'ADMIN' })
    const target = await makeUser()

    const updated = await setUserRole(db, admin.id, target.id, 'ADMIN')
    expect(updated.role).toBe('ADMIN')

    const entries = await listAudit(db)
    expect(entries[0]).toMatchObject({
      action: 'user.role_changed',
      detail: { from: 'USER', to: 'ADMIN' },
    })
  })

  it('demotes an admin while another active admin remains', async () => {
    const owner = await makeUser({ id: 'owner', role: 'ADMIN' })
    const admin = await makeUser({ role: 'ADMIN' })

    const updated = await setUserRole(db, owner.id, admin.id, 'USER')
    expect(updated.role).toBe('USER')
  })

  it('rejects an unknown role value', async () => {
    const admin = await makeUser({ role: 'ADMIN' })
    const target = await makeUser()
    await expect(
      setUserRole(db, admin.id, target.id, 'SUPERUSER' as never),
    ).rejects.toMatchObject({ status: 400 })
  })
})

describe('admin listing', () => {
  it('shows the active plan and hides expired subscriptions', async () => {
    const now = new Date('2026-12-02T12:00:00Z')
    const proPlan = await db.plan.create({
      data: { key: 'PRO', name: 'Pro', interval: 'MONTH', amount: 19900, updatedAt: now },
    })
    const freePlan = await db.plan.create({
      data: { key: 'FREE', name: 'Free', interval: 'MONTH', amount: 0, updatedAt: now },
    })

    const pro = await makeUser({ name: 'Pro Person' })
    const expired = await makeUser({ name: 'Expired Person' })

    await db.subscription.create({
      data: {
        userId: pro.id,
        planId: proPlan.id,
        status: 'ACTIVE',
        currentPeriodEnd: new Date('2027-01-02T12:00:00Z'),
      },
    })
    await db.subscription.create({
      data: {
        userId: expired.id,
        planId: freePlan.id,
        status: 'ACTIVE',
        currentPeriodEnd: new Date('2026-11-01T12:00:00Z'),
      },
    })

    const users = await listAdminUsers(db, {}, now)
    expect(users.find((user) => user.id === pro.id)?.plan).toBe('PRO')
    expect(users.find((user) => user.id === expired.id)?.plan).toBe('FREE')

    const stats = await adminStats(db, now)
    expect(stats.pro).toBe(1)
    expect(stats.total).toBe(2)
  })

  it('filters by query, role and status', async () => {
    const admin = await makeUser({ role: 'ADMIN', name: 'Asha Admin' })
    const suspended = await makeUser({ status: 'SUSPENDED', name: 'Sam Suspended' })

    expect((await listAdminUsers(db, { query: 'Asha' })).map((u) => u.id)).toEqual([admin.id])
    expect((await listAdminUsers(db, { role: 'ADMIN' })).map((u) => u.id)).toEqual([admin.id])
    expect((await listAdminUsers(db, { status: 'SUSPENDED' })).map((u) => u.id)).toEqual([
      suspended.id,
    ])
  })

  it('never returns password hashes or session versions', async () => {
    await makeUser({ role: 'ADMIN' })
    const [user] = await listAdminUsers(db)
    const keys = Object.keys(user)
    expect(keys).not.toContain('passwordHash')
    expect(keys).not.toContain('sessionVersion')
  })
})

describe('audit trail', () => {
  it('ignores a corrupt detail blob instead of failing the page', async () => {
    await db.auditLog.create({
      data: { action: 'user.status_changed', detailJson: 'not json' },
    })
    const [entry] = await listAudit(db)
    expect(entry.detail).toEqual({})
  })

  it('returns newest entries first and caps the limit', async () => {
    for (let index = 0; index < 3; index += 1) {
      await db.auditLog.create({
        data: {
          action: 'user.role_changed',
          detailJson: JSON.stringify({ index }),
          createdAt: new Date(Date.UTC(2026, 0, index + 1)),
        },
      })
    }

    const entries = await listAudit(db, { limit: 2 })
    expect(entries).toHaveLength(2)
    expect(entries[0].detail).toEqual({ index: 2 })
  })
})
