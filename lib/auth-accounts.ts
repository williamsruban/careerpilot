import type { PrismaClient, User } from '@/generated/client'
import { hashPassphrase, verifyPasswordHash } from './auth'
import { DEFAULT_SEARCHES } from './search-defaults'
import { HttpError } from './http'
import { consumeEmailVerification, consumePasswordReset } from './auth-tokens'

/**
 * Account operations shared by the HTTP routes and the tests.
 *
 * Nothing here trusts a client-supplied role or user id: registration always
 * creates USER, and the caller resolves the account from the verified session.
 */

/** A real-looking hash so a missing account costs the same argon2 work. */
const DUMMY_HASH =
  'argon2id:v=19:m=65536,t=3,p=1:AAAAAAAAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

export interface RegisterAccountInput {
  name: string
  email: string
  password: string
  termsAcceptedAt: Date
  /** Null when the deployment requires email verification. */
  emailVerifiedAt: Date | null
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  )
}

/**
 * Create a customer account plus its profile and default searches. The role is
 * hard-coded to USER; there is no registration path to ADMIN.
 */
export async function registerAccount(
  db: PrismaClient,
  input: RegisterAccountInput,
): Promise<User> {
  const existing = await db.user.findUnique({ where: { email: input.email }, select: { id: true } })
  if (existing) throw new HttpError(409, 'That email already has an account.')

  // Hash before opening the transaction: argon2 is deliberately slow and should
  // not hold a write transaction open.
  const passwordHash = hashPassphrase(input.password)

  try {
    return await db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: input.email,
          name: input.name,
          passwordHash,
          role: 'USER',
          termsAcceptedAt: input.termsAcceptedAt,
          emailVerifiedAt: input.emailVerifiedAt,
        },
      })

      await tx.profile.create({
        data: { userId: user.id, email: input.email, fullName: input.name },
      })

      for (const search of DEFAULT_SEARCHES) {
        await tx.searchProfile.create({
          data: {
            userId: user.id,
            name: search.name,
            roleFamily: search.roleFamily,
            keywordsJson: JSON.stringify(search.keywords),
            locationsJson: JSON.stringify(search.locations),
            minScore: 45,
            active: true,
          },
        })
      }

      return user
    })
  } catch (error) {
    // Two registrations can pass the pre-check at the same time; the unique
    // index is the real guard.
    if (isUniqueViolation(error)) throw new HttpError(409, 'That email already has an account.')
    throw error
  }
}

/** Email + password login. Suspended accounts are refused after the hash check. */
export async function authenticateWithPassword(
  db: PrismaClient,
  email: string,
  password: string,
): Promise<User> {
  const user = await db.user.findUnique({ where: { email } })
  const ok = verifyPasswordHash(user?.passwordHash ?? DUMMY_HASH, password)
  if (!user || !ok) throw new HttpError(401, 'Wrong email or password.')
  if (user.status !== 'ACTIVE') {
    throw new HttpError(403, 'This account is suspended. Contact the administrator.')
  }
  return user
}

export async function markLogin(
  db: PrismaClient,
  userId: string,
  now = new Date(),
): Promise<void> {
  await db.user.update({ where: { id: userId }, data: { lastLoginAt: now } })
}

/**
 * Consume a reset token and replace the password in one transaction. The
 * sessionVersion bump revokes every token issued before the reset.
 */
export async function resetPasswordWithToken(
  db: PrismaClient,
  token: string,
  password: string,
  now = new Date(),
): Promise<User> {
  const passwordHash = hashPassphrase(password)

  return db.$transaction(async (tx) => {
    const userId = await consumePasswordReset(tx, token, now)
    if (!userId) throw new HttpError(400, 'This reset link is invalid or has expired.')

    const user = await tx.user.findUnique({ where: { id: userId } })
    if (!user) throw new HttpError(400, 'This reset link is invalid or has expired.')

    return tx.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        sessionVersion: { increment: 1 },
        // Clicking a link sent to the address proves ownership.
        emailVerifiedAt: user.emailVerifiedAt ?? now,
      },
    })
  })
}

/**
 * Consume a verification token and mark the address verified. Returns the
 * user, or null when the token is unknown, used or expired.
 */
export async function verifyEmailWithToken(
  db: PrismaClient,
  token: string,
  now = new Date(),
): Promise<User | null> {
  return db.$transaction(async (tx) => {
    const userId = await consumeEmailVerification(tx, token, now)
    if (!userId) return null

    const user = await tx.user.findUnique({ where: { id: userId } })
    if (!user) return null
    if (user.emailVerifiedAt) return user

    return tx.user.update({ where: { id: userId }, data: { emailVerifiedAt: now } })
  })
}
