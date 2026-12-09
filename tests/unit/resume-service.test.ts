import { createHash, randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaClient } from '@/generated/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { entitlementsFor } from '@/lib/billing/plans'
import { HttpError } from '@/lib/http'
import {
  activateResumeVersion,
  applyResumeToProfile,
  contentDisposition,
  createResumeVariant,
  deleteResumeVariant,
  groupResumes,
  listResumeSkills,
  resumeFileBytes,
  summarizeVariant,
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
    "groupId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "sourceFilename" TEXT,
    "parsedJson" TEXT NOT NULL DEFAULT '{}',
    "tagsJson" TEXT NOT NULL DEFAULT '[]',
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
  )`,
  `CREATE TABLE "ResumeFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "resumeVariantId" TEXT NOT NULL,
    "bytes" BLOB NOT NULL,
    "mimeType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX "ResumeFile_resumeVariantId_key" ON "ResumeFile"("resumeVariantId")`,
  `CREATE TABLE "ResumeSkill" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "resumeVariantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'parsed',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX "ResumeSkill_resumeVariantId_normalized_key" ON "ResumeSkill"("resumeVariantId", "normalized")`,
  `CREATE TABLE "Profile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL DEFAULT 'Chennai',
    "headline" TEXT NOT NULL DEFAULT '',
    "summary" TEXT NOT NULL DEFAULT '',
    "linksJson" TEXT NOT NULL DEFAULT '{}',
    "answersJson" TEXT NOT NULL DEFAULT '{}',
    "updatedAt" DATETIME NOT NULL
  )`,
  `CREATE UNIQUE INDEX "Profile_userId_key" ON "Profile"("userId")`,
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
  await db.resumeSkill.deleteMany()
  await db.resumeFile.deleteMany()
  await db.profile.deleteMany()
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

describe('resume versions', () => {
  it('appends a version inside one theme without consuming another profile slot', async () => {
    await createUser('versioner')
    const first = await createResumeVariant(db, 'versioner', 'FREE', FREE, {
      name: 'Full stack',
      content: RESUME,
      isDefault: true,
    })

    const second = await createResumeVariant(db, 'versioner', 'FREE', FREE, {
      name: 'Full stack',
      content: `${RESUME}\n\nProjects\nBuilt a billing portal.`,
      groupId: first.groupId,
    })

    expect(second.groupId).toBe(first.groupId)
    expect(second.version).toBe(2)

    const variants = await db.resumeVariant.findMany({ where: { userId: 'versioner' } })
    const groups = groupResumes(variants)
    expect(groups).toHaveLength(1)
    expect(groups[0].versions.map((version) => version.version)).toEqual([2, 1])

    // Free still allows only one theme; adding a different theme is rejected.
    await expect(
      createResumeVariant(db, 'versioner', 'FREE', FREE, { name: 'Another', content: RESUME }),
    ).rejects.toMatchObject({ status: 402 })
  })

  it('stores extracted skills and mirrors them when edited manually', async () => {
    await createUser('skills')
    const variant = await createResumeVariant(db, 'skills', 'FREE', FREE, {
      name: 'Skills',
      content: RESUME,
    })

    const parsed = await listResumeSkills(db, 'skills', variant.id)
    expect(parsed.map((skill) => skill.name)).toEqual(expect.arrayContaining(['React', 'Node.js']))

    await updateResumeVariant(db, 'skills', variant.id, { skills: ['GraphQL', 'Kubernetes'] })
    const all = await listResumeSkills(db, 'skills', variant.id)
    const manual = all.filter((skill) => skill.source === 'manual').map((skill) => skill.name)
    expect(manual).toEqual(expect.arrayContaining(['GraphQL', 'Kubernetes']))
  })

  it('keeps the uploaded bytes for a version and downloads them by owner only', async () => {
    await createUser('file-owner')
    await createUser('file-thief')
    const bytes = new TextEncoder().encode('a fake pdf')
    const variant = await createResumeVariant(db, 'file-owner', 'FREE', FREE, {
      name: 'Fake PDF',
      content: RESUME,
      sourceFilename: 'cv.pdf',
      file: {
        bytes,
        mimeType: 'application/pdf',
        sha256: createHash('sha256').update(bytes).digest('hex'),
      },
    })

    const stored = await resumeFileBytes(db, 'file-owner', variant.id)
    expect(stored?.mimeType).toBe('application/pdf')
    expect(new TextDecoder().decode(stored?.bytes)).toBe('a fake pdf')

    await expect(resumeFileBytes(db, 'file-thief', variant.id)).rejects.toMatchObject({ status: 404 })
  })

  it('activates one version at a time', async () => {
    await createUser('activator')
    const first = await createResumeVariant(db, 'activator', 'FREE', FREE, {
      name: 'Mine',
      content: RESUME,
      isDefault: true,
    })
    const second = await createResumeVariant(db, 'activator', 'FREE', FREE, {
      name: 'Mine',
      content: `${RESUME}\n\nProjects\nNew project.`,
      groupId: first.groupId,
    })

    expect(second.isDefault).toBe(false)
    const active = await activateResumeVersion(db, 'activator', second.id)
    expect(active.isDefault).toBe(true)

    const rows = await db.resumeVariant.findMany({ where: { userId: 'activator' } })
    expect(rows.filter((row) => row.isDefault)).toHaveLength(1)
    expect(rows.find((row) => row.id === first.id)?.isDefault).toBe(false)
  })

  it('copies parsed contact details to the profile but keeps user corrections', async () => {
    await createUser('sync')
    const variant = await createResumeVariant(db, 'sync', 'FREE', FREE, {
      name: 'Sync',
      content: RESUME,
    })

    const applied = await applyResumeToProfile(db, 'sync', variant.id, { phone: '+91 90000 00000' })
    expect(applied.fullName).toBe('Asha Menon')
    expect(applied.email).toBe('asha@example.com')
    expect(applied.phone).toBe('+91 90000 00000')

    const profile = await db.profile.findUniqueOrThrow({ where: { userId: 'sync' } })
    expect(profile.fullName).toBe('Asha Menon')
    expect(profile.phone).toBe('+91 90000 00000')
  })
})

describe('resume file headers', () => {
  it('serves inline previews but defaults to an attachment', () => {
    expect(contentDisposition('cv.pdf')).toBe(
      `attachment; filename="cv.pdf"; filename*=UTF-8''cv.pdf`,
    )
    expect(contentDisposition('Asha Menon.pdf', true)).toBe(
      `inline; filename="Asha Menon.pdf"; filename*=UTF-8''Asha%20Menon.pdf`,
    )
  })

  it('strips quotes and newlines and falls back for an empty name', () => {
    const header = contentDisposition('bad"\r\nname.pdf')
    expect(header).toContain('filename="badname.pdf"')
    expect(header).not.toContain('\n')
    expect(contentDisposition('')).toContain('filename="resume"')
  })

  it('keeps non-ASCII names in the encoded filename parameter', () => {
    const header = contentDisposition('Asha–Menon.pdf', true)
    expect(header).toContain('filename="Asha_Menon.pdf"')
    expect(header).toContain(`filename*=UTF-8''Asha%E2%80%93Menon.pdf`)
  })
})

describe('legacy parsed resumes', () => {
  it('fills missing parsed arrays instead of handing undefined to the page', () => {
    const legacy = {
      id: 'legacy',
      userId: 'owner',
      name: 'Old CV',
      contentMd: 'Asha Menon\nasha@example.com\n\nSkills\nReact, Node.js',
      groupId: null,
      version: 1,
      sourceFilename: null,
      parsedJson: JSON.stringify({ name: 'Asha Menon', email: 'asha@example.com' }),
      tagsJson: '[]',
      isDefault: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    }

    const summary = summarizeVariant(legacy as never)
    expect(summary.parsed.skills).toEqual(expect.arrayContaining(['React', 'Node.js']))
    expect(Array.isArray(summary.parsed.warnings)).toBe(true)
    expect(summary.parsed.links).toEqual([])
    expect(Array.isArray(summary.parsed.sections)).toBe(true)
  })
})
