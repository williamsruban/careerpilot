import { randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaClient } from '@/generated/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  EXTENSION_TOKEN_PREFIX,
  authenticateExtensionToken,
  hashExtensionToken,
  issueExtensionToken,
  listExtensionTokens,
  newExtensionToken,
  revokeExtensionToken,
} from '@/lib/extension-tokens'

/**
 * Device tokens are the extension's only credential, so these tests cover the
 * parts a stolen or stale token could exploit: storage, revocation, expiry,
 * suspension, ownership of revoke and the raw value never being persisted.
 */

const dbPath = join(tmpdir(), `careerpilot-ext-${randomUUID()}.db`)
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
  `CREATE TABLE "ExtensionToken" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT 'Browser extension',
    "tokenHash" TEXT NOT NULL,
    "lastUsedAt" DATETIME,
    "expiresAt" DATETIME,
    "revokedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExtensionToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE UNIQUE INDEX "ExtensionToken_tokenHash_key" ON "ExtensionToken"("tokenHash")`,
  `CREATE INDEX "ExtensionToken_userId_revokedAt_idx" ON "ExtensionToken"("userId", "revokedAt")`,
]

const NOW = new Date('2026-12-07T10:00:00Z')

let counter = 0
async function makeUser(status = 'ACTIVE') {
  counter += 1
  return db.user.create({
    data: {
      id: `user-${counter}-${randomUUID().slice(0, 6)}`,
      email: `device${counter}@example.com`,
      name: `Device ${counter}`,
      status: status as 'ACTIVE',
      updatedAt: NOW,
    },
  })
}

beforeAll(async () => {
  for (const statement of SCHEMA) await db.$executeRawUnsafe(statement)
})

beforeEach(async () => {
  await db.extensionToken.deleteMany()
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

describe('token shape', () => {
  it('uses a recognisable prefix and enough entropy', () => {
    const raw = newExtensionToken()
    expect(raw.startsWith(EXTENSION_TOKEN_PREFIX)).toBe(true)
    expect(raw.length).toBeGreaterThan(40)
    expect(raw).not.toBe(newExtensionToken())
  })

  it('hashes deterministically without keeping the raw value', async () => {
    const user = await makeUser()
    const issued = await issueExtensionToken(db, user.id, 'Laptop')
    const row = await db.extensionToken.findUniqueOrThrow({ where: { id: issued.view.id } })

    expect(row.tokenHash).toBe(hashExtensionToken(issued.token))
    expect(row.tokenHash).not.toBe(issued.token)
    expect(JSON.stringify(row)).not.toContain(issued.token)
  })
})

describe('issuing and listing', () => {
  it('returns the raw token once and omits it from the list', async () => {
    const user = await makeUser()
    const issued = await issueExtensionToken(db, user.id, '  Work   laptop  ')

    expect(issued.view.name).toBe('Work laptop')
    expect(issued.view.revokedAt).toBeNull()

    const list = await listExtensionTokens(db, user.id)
    expect(list).toHaveLength(1)
    expect(JSON.stringify(list)).not.toContain(issued.token)
    expect(list[0]).not.toHaveProperty('tokenHash')
  })

  it('does not list another user’s tokens', async () => {
    const alice = await makeUser()
    const bob = await makeUser()
    await issueExtensionToken(db, bob.id, 'Bob phone')

    expect(await listExtensionTokens(db, alice.id)).toEqual([])
  })

  it('caps active tokens per account but allows new ones after revoke', async () => {
    const user = await makeUser()
    for (let index = 0; index < 10; index += 1) {
      await issueExtensionToken(db, user.id, `Device ${index}`)
    }
    await expect(issueExtensionToken(db, user.id, 'Eleven')).rejects.toMatchObject({ status: 400 })

    const list = await listExtensionTokens(db, user.id)
    await revokeExtensionToken(db, user.id, list[0].id)
    await expect(issueExtensionToken(db, user.id, 'Replacement')).resolves.toBeTruthy()
  })
})

describe('authenticating', () => {
  it('resolves an active token to its own user and stamps last use', async () => {
    const user = await makeUser()
    const issued = await issueExtensionToken(db, user.id, 'Laptop')

    const resolved = await authenticateExtensionToken(db, issued.token, NOW)
    expect(resolved?.id).toBe(user.id)

    const row = await db.extensionToken.findUniqueOrThrow({ where: { id: issued.view.id } })
    expect(row.lastUsedAt?.toISOString()).toBe(NOW.toISOString())
  })

  it('never resolves one user from another user’s token', async () => {
    const alice = await makeUser()
    const bob = await makeUser()
    const bobToken = await issueExtensionToken(db, bob.id, 'Bob')

    const resolved = await authenticateExtensionToken(db, bobToken.token, NOW)
    expect(resolved?.id).toBe(bob.id)
    expect(resolved?.id).not.toBe(alice.id)
  })

  it('rejects unknown, malformed and empty tokens', async () => {
    const user = await makeUser()
    await issueExtensionToken(db, user.id, 'Laptop')

    expect(await authenticateExtensionToken(db, undefined, NOW)).toBeNull()
    expect(await authenticateExtensionToken(db, '', NOW)).toBeNull()
    expect(await authenticateExtensionToken(db, 'nonsense', NOW)).toBeNull()
    expect(await authenticateExtensionToken(db, `${EXTENSION_TOKEN_PREFIX}short`, NOW)).toBeNull()
    expect(await authenticateExtensionToken(db, newExtensionToken(), NOW)).toBeNull()
  })

  it('rejects a revoked token', async () => {
    const user = await makeUser()
    const issued = await issueExtensionToken(db, user.id, 'Laptop')
    await revokeExtensionToken(db, user.id, issued.view.id)

    expect(await authenticateExtensionToken(db, issued.token, NOW)).toBeNull()
  })

  it('rejects an expired token', async () => {
    const user = await makeUser()
    const issued = await issueExtensionToken(db, user.id, 'Laptop')
    await db.extensionToken.update({
      where: { id: issued.view.id },
      data: { expiresAt: new Date('2026-12-06T10:00:00Z') },
    })

    expect(await authenticateExtensionToken(db, issued.token, NOW)).toBeNull()
  })

  it('rejects a token whose account is suspended', async () => {
    const user = await makeUser('SUSPENDED')
    const issued = await issueExtensionToken(db, user.id, 'Laptop')

    expect(await authenticateExtensionToken(db, issued.token, NOW)).toBeNull()
  })
})

describe('revoking', () => {
  it('revokes only the caller’s own token', async () => {
    const alice = await makeUser()
    const bob = await makeUser()
    const bobToken = await issueExtensionToken(db, bob.id, 'Bob')

    await expect(revokeExtensionToken(db, alice.id, bobToken.view.id)).rejects.toMatchObject({
      status: 404,
    })

    const stillActive = await authenticateExtensionToken(db, bobToken.token, NOW)
    expect(stillActive?.id).toBe(bob.id)
  })

  it('is idempotent only until the token is already revoked', async () => {
    const user = await makeUser()
    const issued = await issueExtensionToken(db, user.id, 'Laptop')
    await revokeExtensionToken(db, user.id, issued.view.id)

    await expect(revokeExtensionToken(db, user.id, issued.view.id)).rejects.toMatchObject({
      status: 404,
    })
  })
})
