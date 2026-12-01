import { redirect } from 'next/navigation'
import { getPrisma } from './db'
import { HttpError, currentSession } from './http'
import type { User } from '@/generated/client'

/**
 * The pre-tenancy account. Every existing row was backfilled to this id by the
 * tenancy migration, and the passphrase login still signs in as this user.
 */
export const OWNER_ID = 'owner'

/** Null when there is no valid session or the account no longer exists. */
export async function currentUser(): Promise<User | null> {
  const session = await currentSession()
  if (!session) return null
  const db = await getPrisma()
  return db.user.findUnique({ where: { id: session.sub } })
}

/** API guard: a signed-in account, not just a signed cookie. */
export async function requireUser(): Promise<User> {
  const user = await currentUser()
  if (!user) throw new HttpError(401, 'Sign in first.')
  return user
}

/** Server-side admin guard. Never rely on hiding a nav link. */
export async function requireAdmin(): Promise<User> {
  const user = await requireUser()
  if (user.role !== 'ADMIN') throw new HttpError(403, 'Not allowed.')
  return user
}

/** Page guard: redirects instead of returning a JSON 401. */
export async function requirePageUser(): Promise<User> {
  const user = await currentUser()
  if (!user) redirect('/login')
  return user
}
