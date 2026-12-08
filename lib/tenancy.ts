import { redirect } from 'next/navigation'
import { getPrisma } from './db'
import { HttpError, currentSession } from './http'
import { sessionMatchesUser } from './auth'
import { authenticateExtensionToken } from './extension-tokens'
import { isAdminRole } from './roles'
import type { User } from '@/generated/client'

/**
 * The pre-tenancy account. Every existing row was backfilled to this id by the
 * tenancy migration, and the passphrase login still signs in as this user.
 */
export const OWNER_ID = 'owner'

/**
 * Null when there is no valid session, the account no longer exists, the
 * account is suspended/deactivated, or the token predates a sessionVersion
 * bump (password reset, sign out everywhere).
 */
export async function currentUser(): Promise<User | null> {
  const session = await currentSession()
  if (!session) return null
  const db = await getPrisma()
  const user = await db.user.findUnique({ where: { id: session.sub } })
  if (!user) return null
  if (!sessionMatchesUser(session, user)) return null
  return user
}

/** API guard: a signed-in, active account with a current session token. */
export async function requireUser(): Promise<User> {
  const session = await currentSession()
  if (!session) throw new HttpError(401, 'Sign in first.')

  const db = await getPrisma()
  const user = await db.user.findUnique({ where: { id: session.sub } })
  if (!user) throw new HttpError(401, 'Sign in first.')
  if (user.status !== 'ACTIVE') {
    throw new HttpError(403, 'This account is suspended. Contact the administrator.')
  }
  if (session.v !== user.sessionVersion) {
    throw new HttpError(401, 'Your session ended. Sign in again.')
  }
  return user
}

/** Server-side admin guard. Never rely on hiding a nav link. */
export async function requireAdmin(): Promise<User> {
  const user = await requireUser()
  if (!isAdminRole(user.role)) throw new HttpError(403, 'Not allowed.')
  return user
}

/** Plan/pricing administration and role grants beyond ADMIN. */
export async function requireSuperAdmin(): Promise<User> {
  const user = await requireUser()
  if (user.id !== OWNER_ID && user.role !== 'SUPER_ADMIN') {
    throw new HttpError(403, 'Only a super admin can do that.')
  }
  return user
}

/**
 * Guard for extension-facing APIs.
 *
 * A bearer token is used when present and never falls back to the dashboard
 * cookie on failure: an invalid token is a 401, not a silent switch to whoever
 * happens to be signed in. Without a bearer token the normal cookie guard still
 * applies, so the web app and older extension builds keep working.
 */
export async function requireExtensionUser(request: Request): Promise<User> {
  const header = request.headers.get('authorization') ?? ''
  const match = /^Bearer\s+(.+)$/i.exec(header.trim())
  if (!match) return requireUser()

  const db = await getPrisma()
  const user = await authenticateExtensionToken(db, match[1].trim())
  if (!user) throw new HttpError(401, 'This extension token is invalid or was revoked.')
  return user
}

/** Page guard: redirects instead of returning a JSON 401. */
export async function requirePageUser(): Promise<User> {
  const user = await currentUser()
  if (!user) redirect('/login')
  return user
}

/**
 * Page guard for the admin dashboard. A signed-in customer is sent back to the
 * overview rather than shown an "admin only" shell, so the route does not
 * advertise itself. The API guard still returns a 403.
 */
export async function requirePageAdmin(): Promise<User> {
  const user = await requirePageUser()
  if (!isAdminRole(user.role)) redirect('/overview')
  return user
}

/** Page guard for super-admin-only screens (plans, plan versions). */
export async function requirePageSuperAdmin(): Promise<User> {
  const user = await requirePageUser()
  if (user.id !== OWNER_ID && user.role !== 'SUPER_ADMIN') redirect('/overview')
  return user
}
