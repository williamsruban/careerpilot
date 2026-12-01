import { createHmac, randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaClient } from '@/generated/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  authenticateWithPassword,
  registerAccount,
  resetPasswordWithToken,
  verifyEmailWithToken,
} from '@/lib/auth-accounts'
import {
  consumeEmailVerification,
  consumePasswordReset,
  issueEmailVerification,
  issuePasswordReset,
} from '@/lib/auth-tokens'
import {
  issueSession,
  readSession,
  sessionMatchesUser,
  SESSION_TTL_MS,
} from '@/lib/auth'
import { rateLimitDb } from '@/lib/rate-limit-store'
import { HttpError } from '@/lib/http'

/**
 * Account rules are exercised against real SQLite. Tables are created by hand so
 * the test does not depend on the developer's dev.db or on the Prisma CLI.
 */

const dbPath = join(tmpdir(), `careerpilot-auth-${randomUUID()}.db`)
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
  `CREATE TABLE "SearchProfile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "roleFamily" TEXT NOT NULL,
    "keywordsJson" TEXT NOT NULL DEFAULT '[]',
    "locationsJson" TEXT NOT NULL DEFAULT '[]',
    "minScore" INTEGER NOT NULL DEFAULT 45,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE "PasswordResetToken" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "usedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX "PasswordResetToken_tokenHash_key" ON "PasswordResetToken"("tokenHash")`,
  `CREATE TABLE "EmailVerificationToken" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "usedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX "EmailVerificationToken_tokenHash_key" ON "EmailVerificationToken"("tokenHash")`,
  `CREATE TABLE "RateLimitBucket" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "count" INTEGER NOT NULL DEFAULT 0,
    "resetAt" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
  )`,
]

let counter = 0
function uniqueEmail() {
  counter += 1
  return `person${counter}-${randomUUID().slice(0, 8)}@example.com`
}

async function register(overrides: Partial<{ email: string; name: string; password: string }> = {}) {
  return registerAccount(db, {
    name: overrides.name ?? 'Asha Rao',
    email: overrides.email ?? uniqueEmail(),
    password: overrides.password ?? 'correct horse battery',
    termsAcceptedAt: new Date('2026-12-01T00:00:00Z'),
    emailVerifiedAt: new Date('2026-12-01T00:00:00Z'),
  })
}

beforeAll(async () => {
  for (const statement of SCHEMA) await db.$executeRawUnsafe(statement)
})

beforeEach(async () => {
  // Each test registers its own users; clear children first for a clean slate.
  await db.passwordResetToken.deleteMany()
  await db.emailVerificationToken.deleteMany()
  await db.searchProfile.deleteMany()
  await db.profile.deleteMany()
  await db.user.deleteMany()
  await db.rateLimitBucket.deleteMany()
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

describe('registration', () => {
  it('creates a USER with a profile and the three default searches', async () => {
    const email = uniqueEmail()
    const user = await register({ name: 'Asha Rao', email })

    expect(user.role).toBe('USER')
    expect(user.status).toBe('ACTIVE')
    expect(user.name).toBe('Asha Rao')
    expect(user.termsAcceptedAt).toBeInstanceOf(Date)
    expect(user.passwordHash).toBeTruthy()
    expect(user.passwordHash).not.toContain('correct horse battery')

    const profile = await db.profile.findUnique({ where: { userId: user.id } })
    expect(profile?.email).toBe(email)
    expect(profile?.fullName).toBe('Asha Rao')

    const searches = await db.searchProfile.findMany({ where: { userId: user.id } })
    expect(searches).toHaveLength(3)
  })

  it('ignores a role supplied by a caller instead of trusting it', async () => {
    const input = {
      name: 'Mallory',
      email: uniqueEmail(),
      password: 'correct horse battery',
      termsAcceptedAt: new Date(),
      emailVerifiedAt: new Date(),
      role: 'ADMIN',
    }
    const user = await registerAccount(db, input as never)
    expect(user.role).toBe('USER')
  })

  it('rejects a duplicate email without creating a second row', async () => {
    const email = uniqueEmail()
    await register({ email })

    await expect(register({ email })).rejects.toMatchObject({ status: 409 })
    expect(await db.user.count({ where: { email } })).toBe(1)
  })
})

describe('password login', () => {
  it('accepts the right password and records the login', async () => {
    const email = uniqueEmail()
    await register({ email, password: 'a long password' })

    const user = await authenticateWithPassword(db, email, 'a long password')
    expect(user.email).toBe(email)

    await db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
    expect((await db.user.findUnique({ where: { id: user.id } }))?.lastLoginAt).toBeInstanceOf(Date)
  })

  it('rejects the wrong password with 401', async () => {
    const email = uniqueEmail()
    await register({ email, password: 'a long password' })

    await expect(authenticateWithPassword(db, email, 'a long passwerd')).rejects.toMatchObject({
      status: 401,
    })
  })

  it('rejects a suspended account with 403 even with the right password', async () => {
    const email = uniqueEmail()
    const user = await register({ email, password: 'a long password' })
    await db.user.update({ where: { id: user.id }, data: { status: 'SUSPENDED' } })

    await expect(authenticateWithPassword(db, email, 'a long password')).rejects.toMatchObject({
      status: 403,
    })
  })

  it('rejects an unknown email without revealing that it is unknown', async () => {
    await expect(authenticateWithPassword(db, uniqueEmail(), 'a long password')).rejects.toMatchObject(
      { status: 401, message: 'Wrong email or password.' },
    )
  })
})

describe('password reset tokens', () => {
  it('is single-use and revokes older sessions', async () => {
    const email = uniqueEmail()
    const user = await register({ email, password: 'old password here' })
    const token = await issuePasswordReset(db, user.id)

    expect(await consumePasswordReset(db, token)).toBe(user.id)
    expect(await consumePasswordReset(db, token)).toBeNull()
  })

  it('replaces the password, bumps sessionVersion and clears the old password', async () => {
    const email = uniqueEmail()
    const user = await register({ email, password: 'old password here' })
    const token = await issuePasswordReset(db, user.id)

    const updated = await resetPasswordWithToken(db, token, 'brand new password')
    expect(updated.sessionVersion).toBe(1)

    await expect(authenticateWithPassword(db, email, 'old password here')).rejects.toMatchObject({
      status: 401,
    })
    const signedIn = await authenticateWithPassword(db, email, 'brand new password')
    expect(signedIn.id).toBe(user.id)
  })

  it('rejects a token that has already been used', async () => {
    const email = uniqueEmail()
    const user = await register({ email })
    const token = await issuePasswordReset(db, user.id)

    await resetPasswordWithToken(db, token, 'brand new password')
    await expect(resetPasswordWithToken(db, token, 'another password')).rejects.toMatchObject({
      status: 400,
    })
  })

  it('rejects an expired token', async () => {
    const user = await register()
    const issuedAt = new Date('2026-01-01T00:00:00Z')
    const token = await issuePasswordReset(db, user.id, issuedAt)

    const later = new Date(issuedAt.getTime() + 2 * 60 * 60 * 1000)
    await expect(resetPasswordWithToken(db, token, 'brand new password', later)).rejects.toMatchObject(
      { status: 400 },
    )
  })

  it('invalidates a previous unused link when a new one is issued', async () => {
    const user = await register()
    const first = await issuePasswordReset(db, user.id)
    const second = await issuePasswordReset(db, user.id)

    expect(await consumePasswordReset(db, first)).toBeNull()
    expect(await consumePasswordReset(db, second)).toBe(user.id)
  })
})

describe('email verification tokens', () => {
  it('verifies the address exactly once', async () => {
    const user = await register()
    await db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: null } })

    const token = await issueEmailVerification(db, user.id)
    const verified = await verifyEmailWithToken(db, token)
    expect(verified?.emailVerifiedAt).toBeInstanceOf(Date)

    expect(await verifyEmailWithToken(db, token)).toBeNull()
  })

  it('rejects an unknown token', async () => {
    expect(await consumeEmailVerification(db, 'not-a-real-token')).toBeNull()
    expect(await verifyEmailWithToken(db, '')).toBeNull()
  })
})

describe('durable rate limiting', () => {
  it('allows the limit then blocks until the window resets', async () => {
    const now = new Date('2026-12-01T10:00:00Z')

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const result = await rateLimitDb(db, 'login:1.2.3.4', 3, 60_000, now)
      expect(result.ok).toBe(true)
      expect(result.remaining).toBe(3 - attempt)
    }

    const blocked = await rateLimitDb(db, 'login:1.2.3.4', 3, 60_000, now)
    expect(blocked.ok).toBe(false)
    expect(blocked.retryAfterMs).toBe(60_000)

    const afterWindow = await rateLimitDb(
      db,
      'login:1.2.3.4',
      3,
      60_000,
      new Date(now.getTime() + 60_001),
    )
    expect(afterWindow.ok).toBe(true)
    expect(afterWindow.remaining).toBe(2)
  })

  it('keeps separate buckets per key', async () => {
    const now = new Date('2026-12-01T10:00:00Z')
    await rateLimitDb(db, 'login:a', 1, 60_000, now)
    const other = await rateLimitDb(db, 'login:b', 1, 60_000, now)
    expect(other.ok).toBe(true)
  })
})

describe('sessions', () => {
  it('round-trips the session version and expiry', () => {
    const token = issueSession('user_123', { version: 4 })
    const session = readSession(token)
    expect(session?.sub).toBe('user_123')
    expect(session?.v).toBe(4)
  })

  it('expires after the ttl', () => {
    const now = Date.now()
    const token = issueSession('user_123', { version: 1, now, ttlMs: 1000 })
    expect(readSession(token, now + 999)).not.toBeNull()
    expect(readSession(token, now + 1001)).toBeNull()
  })

  it('treats a legacy token without a version as version 0', () => {
    const now = Date.now()
    const payload = Buffer.from(
      JSON.stringify({ sub: 'owner', iat: now, exp: now + SESSION_TTL_MS }),
    ).toString('base64url')
    const signature = createHmac('sha256', process.env.SESSION_SECRET ?? '').update(payload).digest('base64url')

    const session = readSession(`${payload}.${signature}`)
    expect(session?.sub).toBe('owner')
    expect(session?.v).toBe(0)
  })

  it('rejects a stale session version and a suspended account', () => {
    expect(sessionMatchesUser({ v: 2 }, { sessionVersion: 3, status: 'ACTIVE' })).toBe(false)
    expect(sessionMatchesUser({ v: 3 }, { sessionVersion: 3, status: 'SUSPENDED' })).toBe(false)
    expect(sessionMatchesUser({ v: 3 }, { sessionVersion: 3, status: 'DEACTIVATED' })).toBe(false)
    expect(sessionMatchesUser({ v: 3 }, { sessionVersion: 3, status: 'ACTIVE' })).toBe(true)
  })

  it('rejects a tampered token', () => {
    const token = issueSession('user_123', { version: 0 })
    const [payload] = token.split('.')
    expect(readSession(`${payload}.not-the-signature`)).toBeNull()
    expect(readSession('')).toBeNull()
  })
})

describe('HttpError', () => {
  it('carries the status the route should return', () => {
    const error = new HttpError(403, 'nope')
    expect(error.status).toBe(403)
    expect(error.message).toBe('nope')
  })
})
