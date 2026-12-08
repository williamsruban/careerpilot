import { randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaClient } from '@/generated/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createAdminJob,
  deleteJob,
  listAdminJobs,
  moderateJob,
  setJobFlags,
  updateAdminJob,
} from '@/lib/admin/jobs'

/**
 * Platform jobs are separate from customer captures: they are approved on
 * creation, moderated in place, and every change is audited.
 */

const dbPath = join(tmpdir(), `careerpilot-admin-jobs-${randomUUID()}.db`)
const adapter = new PrismaBetterSqlite3({ url: `file:${dbPath}` })
const db: PrismaClient = new PrismaClient({ adapter } as never)
const NOW = new Date('2026-12-02T12:00:00Z')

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
  `CREATE UNIQUE INDEX "User_email_key" ON "User"("email")`,
  `CREATE TABLE "JobPosting" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL DEFAULT 'owner',
    "source" TEXT NOT NULL DEFAULT 'manual',
    "externalUrl" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "location" TEXT NOT NULL DEFAULT '',
    "workMode" TEXT NOT NULL DEFAULT 'ONSITE',
    "roleFamily" TEXT,
    "descriptionMd" TEXT NOT NULL DEFAULT '',
    "salaryNote" TEXT,
    "postedAt" DATETIME,
    "capturedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rawJson" TEXT,
    "embedding" BLOB,
    "embeddingModel" TEXT,
    "visibility" TEXT NOT NULL DEFAULT 'PRIVATE',
    "origin" TEXT NOT NULL DEFAULT 'USER',
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "moderationStatus" TEXT NOT NULL DEFAULT 'APPROVED',
    "createdByAdminId" TEXT,
    "sharedFromJobId" TEXT
  )`,
  `CREATE UNIQUE INDEX "JobPosting_userId_dedupeKey_key" ON "JobPosting"("userId", "dedupeKey")`,
  `CREATE TABLE "JobActivity" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "actorId" TEXT,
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
  `CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "actorId" TEXT,
    "targetId" TEXT,
    "action" TEXT NOT NULL,
    "detailJson" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
]

async function makeUser(id: string, role = 'USER') {
  return db.user.create({
    data: { id, name: id, email: `${id}@example.com`, role, updatedAt: NOW } as never,
  })
}

beforeAll(async () => {
  for (const statement of SCHEMA) await db.$executeRawUnsafe(statement)
})

beforeEach(async () => {
  await db.auditLog.deleteMany()
  await db.notification.deleteMany()
  await db.jobActivity.deleteMany()
  await db.jobPosting.deleteMany()
  await db.user.deleteMany()
  await makeUser('admin', 'ADMIN')
  await makeUser('customer')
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

describe('creating platform jobs', () => {
  it('creates an approved ADMIN job and audits it', async () => {
    const job = await createAdminJob(db, 'admin', {
      title: 'Senior backend engineer',
      company: 'CareerPilot',
      location: 'Chennai · Remote',
      description: 'Node, TypeScript, Postgres',
      url: 'https://example.com/jobs/1',
      featured: true,
    })

    expect(job.origin).toBe('ADMIN')
    expect(job.moderationStatus).toBe('APPROVED')
    expect(job.verified).toBe(true)
    expect(job.createdByAdminId).toBe('admin')

    const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'job.created' } })
    expect(audit.targetId).toBeNull()
    expect(JSON.parse(audit.detailJson).jobId).toBe(job.id)
  })

  it('requires a title and company', async () => {
    await expect(
      createAdminJob(db, 'admin', { title: ' ', company: 'Acme' }),
    ).rejects.toMatchObject({ status: 400 })
  })
})

describe('moderation', () => {
  it('approves a pending customer job and notifies the owner once', async () => {
    const job = await db.jobPosting.create({
      data: {
        userId: 'customer',
        externalUrl: 'https://example.com/customer',
        dedupeKey: randomUUID(),
        title: 'Designer',
        company: 'Acme',
        location: '',
        visibility: 'PUBLIC',
        moderationStatus: 'PENDING',
      },
    })

    await moderateJob(db, 'admin', job.id, 'APPROVED')
    await moderateJob(db, 'admin', job.id, 'APPROVED')

    const updated = await db.jobPosting.findUniqueOrThrow({ where: { id: job.id } })
    expect(updated.moderationStatus).toBe('APPROVED')
    expect(await db.notification.count({ where: { userId: 'customer' } })).toBe(1)
    expect(await db.auditLog.count({ where: { action: 'job.moderated' } })).toBe(2)
  })

  it('hides a rejected job without deleting it', async () => {
    const job = await db.jobPosting.create({
      data: {
        userId: 'customer',
        externalUrl: 'https://example.com/reject',
        dedupeKey: randomUUID(),
        title: 'Spam',
        company: 'Acme',
        location: '',
        visibility: 'PUBLIC',
        moderationStatus: 'PENDING',
      },
    })

    await moderateJob(db, 'admin', job.id, 'REJECTED')
    const updated = await db.jobPosting.findUniqueOrThrow({ where: { id: job.id } })
    expect(updated.moderationStatus).toBe('REJECTED')
    expect(updated.visibility).toBe('PRIVATE')
  })
})

describe('customer jobs', () => {
  it('never lets an admin edit a customer job through the platform editor', async () => {
    const job = await db.jobPosting.create({
      data: {
        userId: 'customer',
        externalUrl: 'https://example.com/customer-edit',
        dedupeKey: randomUUID(),
        title: 'Original',
        company: 'Acme',
        location: '',
      },
    })
    await expect(updateAdminJob(db, 'admin', job.id, { title: 'Hijacked' })).rejects.toMatchObject({
      status: 404,
    })
    const unchanged = await db.jobPosting.findUniqueOrThrow({ where: { id: job.id } })
    expect(unchanged.title).toBe('Original')
  })

  it('deletes a job and records the audit entry', async () => {
    const job = await createAdminJob(db, 'admin', { title: 'Temp', company: 'Acme' })
    await deleteJob(db, 'admin', job.id)
    expect(await db.jobPosting.count({ where: { id: job.id } })).toBe(0)
    expect(await db.auditLog.count({ where: { action: 'job.deleted' } })).toBe(1)
  })
})

describe('listing and flags', () => {
  it('filters by origin and toggles featured and verified', async () => {
    const platform = await createAdminJob(db, 'admin', { title: 'Platform', company: 'Acme' })
    await db.jobPosting.create({
      data: {
        userId: 'customer',
        externalUrl: 'https://example.com/mine',
        dedupeKey: randomUUID(),
        title: 'Mine',
        company: 'Acme',
        location: '',
      },
    })

    const adminJobs = await listAdminJobs(db, { origin: 'ADMIN' })
    expect(adminJobs.map((job) => job.id)).toEqual([platform.id])

    await setJobFlags(db, 'admin', platform.id, { featured: true, verified: false })
    const reloaded = await db.jobPosting.findUniqueOrThrow({ where: { id: platform.id } })
    expect(reloaded.featured).toBe(true)
    expect(reloaded.verified).toBe(false)
  })
})
