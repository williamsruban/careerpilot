import { createHash, randomBytes } from 'node:crypto'
import type { PrismaClient } from '@/generated/client'

/**
 * Password-reset and email-verification tokens.
 *
 * Only a SHA-256 hash is stored, so a database leak cannot be replayed as a
 * working link. Tokens are single-use and short-lived. Issuing a new token for
 * a user invalidates their older unused links.
 */

export const EMAIL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000
export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000

type TokenStore = Pick<PrismaClient, 'passwordResetToken' | 'emailVerificationToken'>

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function newToken(): string {
  return randomBytes(32).toString('base64url')
}

export async function issuePasswordReset(
  db: TokenStore,
  userId: string,
  now = new Date(),
): Promise<string> {
  const token = newToken()
  await db.passwordResetToken.deleteMany({ where: { userId, usedAt: null } })
  await db.passwordResetToken.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(now.getTime() + RESET_TOKEN_TTL_MS),
    },
  })
  return token
}

/** Returns the user id exactly once, or null for unknown/used/expired tokens. */
export async function consumePasswordReset(
  db: TokenStore,
  token: string,
  now = new Date(),
): Promise<string | null> {
  if (!token) return null

  const row = await db.passwordResetToken.findUnique({ where: { tokenHash: hashToken(token) } })
  if (!row || row.usedAt || row.expiresAt <= now) return null

  // Conditional update makes two concurrent clicks race safely: only one wins.
  const claimed = await db.passwordResetToken.updateMany({
    where: { id: row.id, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  })
  return claimed.count === 1 ? row.userId : null
}

export async function issueEmailVerification(
  db: TokenStore,
  userId: string,
  now = new Date(),
): Promise<string> {
  const token = newToken()
  await db.emailVerificationToken.deleteMany({ where: { userId, usedAt: null } })
  await db.emailVerificationToken.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(now.getTime() + EMAIL_TOKEN_TTL_MS),
    },
  })
  return token
}

export async function consumeEmailVerification(
  db: TokenStore,
  token: string,
  now = new Date(),
): Promise<string | null> {
  if (!token) return null

  const row = await db.emailVerificationToken.findUnique({ where: { tokenHash: hashToken(token) } })
  if (!row || row.usedAt || row.expiresAt <= now) return null

  const claimed = await db.emailVerificationToken.updateMany({
    where: { id: row.id, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  })
  return claimed.count === 1 ? row.userId : null
}
