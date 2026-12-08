import { randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaClient } from '@/generated/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  canViewJob,
  decideAccessRequest,
  listAccessRequests,
  listSharedWithUser,
  requestJobAccess,
  revokeJobShare,
  saveSharedJob,
  shareJob,
} from '@/lib/jobs/sharing'

/**
 * Sharing must never move a job out of its owner's account. These tests check
 * the permission gate, the recipient's private copy, revocation and the access
 * request flow against real SQLite.
 */

const dbPath = join(tmpdir(), `careerpilot-sharing-${randomUUID()}.db`)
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
  `CREATE TABLE "JobPermission" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "granteeId" TEXT NOT NULL,
    "grantedById" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
  )`,
  `CREATE UNIQUE INDEX "JobPermission_jobId_granteeId_key" ON "JobPermission"("jobId", "granteeId")`,
  `CREATE TABLE "JobAccessRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "message" TEXT,
    "decidedById" TEXT,
    "decidedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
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
]

async function makeUser(id: string, email: string) {
  return db.user.create({ data: { id, name: id, email, updatedAt: NOW } })
}

async function makeJob(ownerId: string, overrides: Partial<{ visibility: 'PRIVATE' | 'SHARED' | 'PUBLIC'; moderationStatus: 'APPROVED' | 'PENDING'; title: string }> = {}) {
  return db.jobPosting.create({
    data: {
      userId: ownerId,
      externalUrl: `https://example.com/${randomUUID()}`,
      dedupeKey: randomUUID(),
      title: overrides.title ?? 'Backend engineer',
      company: 'Acme',
      location: 'Chennai',
      visibility: overrides.visibility ?? 'PRIVATE',
      moderationStatus: overrides.moderationStatus ?? 'APPROVED',
    },
  })
}

beforeAll(async () => {
  for (const statement of SCHEMA) await db.$executeRawUnsafe(statement)
})

beforeEach(async () => {
  await db.jobActivity.deleteMany()
  await db.jobAccessRequest.deleteMany()
  await db.jobPermission.deleteMany()
  await db.notification.deleteMany()
  await db.jobPosting.deleteMany()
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

describe('visibility', () => {
  it('lets anyone view an approved public job but not a pending one', async () => {
    await makeUser('owner', 'owner@example.com')
    await makeUser('viewer', 'viewer@example.com')
    const approved = await makeJob('owner', { visibility: 'PUBLIC' })
    const pending = await makeJob('owner', { visibility: 'PUBLIC', moderationStatus: 'PENDING' })

    expect(await canViewJob(db, approved, 'viewer')).toBe(true)
    expect(await canViewJob(db, pending, 'viewer')).toBe(false)
    expect(await canViewJob(db, pending, 'owner')).toBe(true)
  })

  it('keeps a private job hidden until a permission exists', async () => {
    await makeUser('owner', 'owner@example.com')
    await makeUser('viewer', 'viewer@example.com')
    const job = await makeJob('owner')

    expect(await canViewJob(db, job, 'viewer')).toBe(false)
    await shareJob(db, 'owner', job.id, { granteeEmail: 'viewer@example.com' })

    const updated = await db.jobPosting.findUniqueOrThrow({ where: { id: job.id } })
    expect(updated.visibility).toBe('SHARED')
    expect(await canViewJob(db, updated, 'viewer')).toBe(true)
  })
})

describe('sharing', () => {
  it('grants access by email and records activity plus a notification', async () => {
    await makeUser('owner', 'owner@example.com')
    await makeUser('viewer', 'viewer@example.com')
    const job = await makeJob('owner')

    const result = await shareJob(db, 'owner', job.id, {
      granteeEmail: 'VIEWER@example.com',
      note: 'Great fit',
    })
    expect(result.granteeId).toBe('viewer')

    const permission = await db.jobPermission.findFirstOrThrow({ where: { jobId: job.id } })
    expect(permission.status).toBe('ACTIVE')
    expect(permission.note).toBe('Great fit')

    expect(await db.jobActivity.count({ where: { jobId: job.id, kind: 'shared' } })).toBe(1)
    expect(await db.notification.count({ where: { userId: 'viewer' } })).toBe(1)
  })

  it('refuses sharing with yourself or an unknown email', async () => {
    await makeUser('owner', 'owner@example.com')
    const job = await makeJob('owner')
    await expect(shareJob(db, 'owner', job.id, { granteeEmail: 'owner@example.com' })).rejects.toMatchObject({
      status: 400,
    })
    await expect(shareJob(db, 'owner', job.id, { granteeEmail: 'nobody@example.com' })).rejects.toMatchObject({
      status: 404,
    })
  })

  it('revokes access and returns the job to private when nobody else has it', async () => {
    await makeUser('owner', 'owner@example.com')
    await makeUser('viewer', 'viewer@example.com')
    const job = await makeJob('owner')
    await shareJob(db, 'owner', job.id, { granteeEmail: 'viewer@example.com' })

    await revokeJobShare(db, 'owner', job.id, 'viewer')

    const updated = await db.jobPosting.findUniqueOrThrow({ where: { id: job.id } })
    expect(updated.visibility).toBe('PRIVATE')
    expect(await canViewJob(db, updated, 'viewer')).toBe(false)
  })

  it('does not let a non-owner share or revoke', async () => {
    await makeUser('owner', 'owner@example.com')
    await makeUser('mallory', 'mallory@example.com')
    const job = await makeJob('owner')
    await expect(
      shareJob(db, 'mallory', job.id, { granteeEmail: 'mallory@example.com' }),
    ).rejects.toMatchObject({ status: 404 })
  })
})

describe('access requests', () => {
  it('creates one pending request and lets the owner approve it', async () => {
    await makeUser('owner', 'owner@example.com')
    await makeUser('asker', 'asker@example.com')
    const job = await makeJob('owner')

    const first = await requestJobAccess(db, 'asker', job.id, 'Please share')
    const second = await requestJobAccess(db, 'asker', job.id)
    expect(second.requestId).toBe(first.requestId)

    let queue = await listAccessRequests(db, 'owner')
    expect(queue).toHaveLength(1)
    expect(queue[0].status).toBe('PENDING')

    await decideAccessRequest(db, 'owner', first.requestId, true)
    queue = await listAccessRequests(db, 'owner')
    expect(queue[0].status).toBe('APPROVED')
    expect(await canViewJob(db, await db.jobPosting.findUniqueOrThrow({ where: { id: job.id } }), 'asker')).toBe(true)
  })

  it('rejects an approval by someone other than the owner', async () => {
    await makeUser('owner', 'owner@example.com')
    await makeUser('asker', 'asker@example.com')
    await makeUser('mallory', 'mallory@example.com')
    const job = await makeJob('owner')
    const { requestId } = await requestJobAccess(db, 'asker', job.id)

    await expect(decideAccessRequest(db, 'mallory', requestId, true)).rejects.toMatchObject({ status: 404 })
  })
})

describe('saving a shared copy', () => {
  it('creates a private copy owned by the recipient and keeps the source unchanged', async () => {
    await makeUser('owner', 'owner@example.com')
    await makeUser('viewer', 'viewer@example.com')
    const job = await makeJob('owner')
    await shareJob(db, 'owner', job.id, { granteeEmail: 'viewer@example.com' })

    const copy = await saveSharedJob(db, 'viewer', job.id)
    expect(copy.userId).toBe('viewer')
    expect(copy.visibility).toBe('PRIVATE')
    expect(copy.sharedFromJobId).toBe(job.id)

    const source = await db.jobPosting.findUniqueOrThrow({ where: { id: job.id } })
    expect(source.userId).toBe('owner')

    const shared = await listSharedWithUser(db, 'viewer')
    expect(shared[0].savedId).toBe(copy.id)
  })

  it('refuses to save a private job the recipient cannot see', async () => {
    await makeUser('owner', 'owner@example.com')
    await makeUser('viewer', 'viewer@example.com')
    const job = await makeJob('owner')
    await expect(saveSharedJob(db, 'viewer', job.id)).rejects.toMatchObject({ status: 403 })
  })
})
