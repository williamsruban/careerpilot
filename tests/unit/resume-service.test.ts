import { randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaClient } from '@/generated/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { entitlementsFor } from '@/lib/billing/plans'
import { HttpError } from '@/lib/http'
import {
  createResumeVariant,
  deleteResumeVariant,
  updateResumeVariant,
} from '@/lib/resume/service'

/**
 * Resume ownership and plan limits are enforced in the service, so they are
 * tested against real SQLite. The schema is created by hand to keep the test
 * independent of dev.db.
 */

const dbPath = join(tmpdir(), `careerpilot-resume-${randomUUID()}.db`)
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
  `CREATE TABLE "ResumeVariant" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL DEFAULT 'owner',
    "name" TEXT NOT NULL,
    "contentMd" TEXT NOT NULL,
    "sourceFilename" TEXT,
    "parsedJson" TEXT NOT NULL DEFAULT '{}',
    "tagsJson" TEXT NOT NULL DEFAULT '[]',
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
  )`,
]

const RESUME = `Asha Menon
asha@example.com
+91 98765 43210

Summary
Seven years building payment systems with React and Node.

Skills
React, TypeScript, Node.js, PostgreSQL

Experience
- Built a payments dashboard in React.`

const FREE = entitlementsFor('FREE')
const PRO = entitlementsFor('PRO')

async function createUser(id: string) {
  await db.user.create({ data: { id, name: id } })
}

beforeAll(async () => {
  for (const statement of SCHEMA) await db.$executeRawUnsafe(statement)
})

beforeEach(async () => {
  await db.resumeVariant.deleteMany()
  await db.user.deleteMany()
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

describe('resume profiles', () => {
  it('makes the first resume the default', async () => {
    await createUser('free')

    const variant = await createResumeVariant(db, 'free', 'FREE', FREE, {
      name: 'Full stack',
      content: RESUME,
    })

    expect(variant.isDefault).toBe(true)
    expect(variant.parsedJson).toContain('asha@example.com')
    expect(JSON.parse(variant.tagsJson)).toEqual(expect.arrayContaining(['React']))
  })

  it('rejects a second resume on Free with an upgrade payload', async () => {
    await createUser('free-2')
    await createResumeVariant(db, 'free-2', 'FREE', FREE, { name: 'One', content: RESUME })

    let caught: unknown
    try {
      await createResumeVariant(db, 'free-2', 'FREE', FREE, { name: 'Two', content: RESUME })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(HttpError)
    expect((caught as HttpError).status).toBe(402)
    expect((caught as HttpError).extra).toMatchObject({
      code: 'UPGRADE_REQUIRED',
      feature: 'resume_profiles',
      plan: 'FREE',
      used: 1,
      limit: 1,
    })
  })

  it('allows three resumes on Pro and rejects the fourth', async () => {
    await createUser('pro')
    for (const name of ['One', 'Two', 'Three']) {
      await createResumeVariant(db, 'pro', 'PRO', PRO, { name, content: RESUME })
    }

    await expect(
      createResumeVariant(db, 'pro', 'PRO', PRO, { name: 'Four', content: RESUME }),
    ).rejects.toMatchObject({ status: 402 })
  })

  it('moves the default flag instead of leaving two defaults', async () => {
    await createUser('pro-default')
    const first = await createResumeVariant(db, 'pro-default', 'PRO', PRO, {
      name: 'One',
      content: RESUME,
    })
    const second = await createResumeVariant(db, 'pro-default', 'PRO', PRO, {
      name: 'Two',
      content: RESUME,
    })

    await updateResumeVariant(db, 'pro-default', second.id, { isDefault: true })

    const rows = await db.resumeVariant.findMany({ where: { userId: 'pro-default' } })
    expect(rows.filter((row) => row.isDefault)).toHaveLength(1)
    expect(rows.find((row) => row.id === first.id)?.isDefault).toBe(false)
  })

  it('promotes the oldest remaining resume when the default is deleted', async () => {
    await createUser('pro-delete')
    const first = await createResumeVariant(db, 'pro-delete', 'PRO', PRO, {
      name: 'One',
      content: RESUME,
    })
    const second = await createResumeVariant(db, 'pro-delete', 'PRO', PRO, {
      name: 'Two',
      content: RESUME,
    })

    await deleteResumeVariant(db, 'pro-delete', first.id)

    const remaining = await db.resumeVariant.findMany({ where: { userId: 'pro-delete' } })
    expect(remaining).toHaveLength(1)
    expect(remaining[0].id).toBe(second.id)
    expect(remaining[0].isDefault).toBe(true)
  })

  it('re-parses the stored text when it is edited', async () => {
    await createUser('editor')
    const variant = await createResumeVariant(db, 'editor', 'FREE', FREE, {
      name: 'One',
      content: RESUME,
    })

    const updated = await updateResumeVariant(db, 'editor', variant.id, {
      content: `Sam Rao\nsam@example.com\n\nSkills\nJava, Spring, JPA`,
    })

    expect(updated.contentMd).toContain('Sam Rao')
    expect(JSON.parse(updated.parsedJson).skills).toEqual(expect.arrayContaining(['Java']))
  })
})

describe('resume ownership', () => {
  it('does not let one user update another user’s resume', async () => {
    await createUser('alice')
    await createUser('mallory')
    const variant = await createResumeVariant(db, 'alice', 'FREE', FREE, {
      name: 'Alice',
      content: RESUME,
    })

    await expect(
      updateResumeVariant(db, 'mallory', variant.id, { name: 'Hijacked' }),
    ).rejects.toMatchObject({ status: 404 })

    const row = await db.resumeVariant.findUnique({ where: { id: variant.id } })
    expect(row?.name).toBe('Alice')
  })

  it('does not let one user delete another user’s resume', async () => {
    await createUser('alice-2')
    await createUser('mallory-2')
    const variant = await createResumeVariant(db, 'alice-2', 'FREE', FREE, {
      name: 'Alice',
      content: RESUME,
    })

    await expect(deleteResumeVariant(db, 'mallory-2', variant.id)).rejects.toMatchObject({
      status: 404,
    })
    expect(await db.resumeVariant.count({ where: { id: variant.id } })).toBe(1)
  })

  it('counts only the user’s own resumes against the limit', async () => {
    await createUser('alice-3')
    await createUser('bob-3')
    await createResumeVariant(db, 'alice-3', 'FREE', FREE, { name: 'Alice', content: RESUME })

    const bob = await createResumeVariant(db, 'bob-3', 'FREE', FREE, { name: 'Bob', content: RESUME })
    expect(bob.isDefault).toBe(true)
  })
})
