import { createHmac, timingSafeEqual } from 'node:crypto'
import { argon2id } from '@noble/hashes/argon2.js'
import { randomBytes } from '@noble/hashes/utils.js'
import { getEnv } from './env'

export const SESSION_COOKIE = 'cp_session'
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
/** "Remember me" keeps the cookie for a month instead of a week. */
export const REMEMBER_TTL_MS = 30 * 24 * 60 * 60 * 1000

export interface Session {
  sub: string
  /** The account's sessionVersion when this token was issued. */
  v: number
  iat: number
  exp: number
}

export interface SessionOptions {
  version?: number
  now?: number
  ttlMs?: number
}

/** Session subjects are user ids (cuid for new accounts, "owner" for the original). */
const SESSION_SUBJECT = /^[A-Za-z0-9_-]{1,64}$/

// The test suite hashes a dozen passwords per run; full-strength argon2 would
// spend a minute on that. The stored hash records its own parameters, so a hash
// made with either setting verifies with the same code path. Production never
// reads this branch.
const ARGON =
  process.env.NODE_ENV === 'test'
    ? ({ t: 1, m: 256, p: 1, dkLen: 32 } as const)
    : ({ t: 3, m: 65536, p: 1, dkLen: 32 } as const)

function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url')
}

/**
 * `argon2id:v=19:m=65536,t=3,p=1:<salt>:<hash>`
 *
 * Deliberately not the `$`-prefixed PHC string: Next loads .env through
 * dotenv-expand, which would try to interpolate `$argon2id`. Colon-separated
 * carries identical data and survives any .env parser.
 */
export function hashPassphrase(passphrase: string): string {
  const salt = randomBytes(16)
  const hash = argon2id(passphrase, salt, ARGON)
  const params = `m=${ARGON.m},t=${ARGON.t},p=${ARGON.p}`
  return `argon2id:v=19:${params}:${b64url(salt)}:${b64url(hash)}`
}

export function verifyPassphrase(passphrase: string): boolean {
  return verifyPasswordHash(getEnv().APP_PASSPHRASE_HASH, passphrase)
}

/**
 * Verifies any stored argon2id hash. Used for the owner passphrase and for
 * customer passwords; the stored format is identical.
 */
export function verifyPasswordHash(stored: string, password: string): boolean {
  const parts = stored.split(':')
  // argon2id, v=19, params, salt, hash
  if (parts.length !== 5 || parts[0] !== 'argon2id') return false

  const params = Object.fromEntries(
    parts[2].split(',').map((pair) => {
      const [k, v] = pair.split('=')
      return [k, Number(v)]
    }),
  ) as { m: number; t: number; p: number }

  const salt = Buffer.from(parts[3], 'base64url')
  const expected = Buffer.from(parts[4], 'base64url')
  const actual = Buffer.from(
    argon2id(password, salt, { t: params.t, m: params.m, p: params.p, dkLen: expected.length }),
  )
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

export function issueSession(sub = 'owner', options: SessionOptions = {}): string {
  const { version = 0, now = Date.now(), ttlMs = SESSION_TTL_MS } = options
  const session: Session = { sub, v: version, iat: now, exp: now + ttlMs }
  const payload = Buffer.from(JSON.stringify(session)).toString('base64url')
  return `${payload}.${sign(payload, getEnv().SESSION_SECRET)}`
}

export function readSession(token: string | undefined | null, now = Date.now()): Session | null {
  if (!token) return null
  const [payload, signature] = token.split('.')
  if (!payload || !signature) return null

  const expected = sign(payload, getEnv().SESSION_SECRET)
  const a = Buffer.from(signature)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null

  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Session
    if (typeof session.sub !== 'string' || !SESSION_SUBJECT.test(session.sub)) return null
    if (typeof session.exp !== 'number') return null
    // Tokens issued before sessionVersion existed have no `v`; treat them as 0.
    const version = session.v === undefined ? 0 : session.v
    if (!Number.isInteger(version) || version < 0) return null
    if (session.exp <= now) return null
    return { ...session, v: version }
  } catch {
    return null
  }
}

/**
 * A signed session is not enough: the account must still be active and the
 * token must carry the current sessionVersion. Bumping the version (password
 * reset, sign out everywhere) invalidates every older token at once.
 */
export function sessionMatchesUser(
  session: Pick<Session, 'v'>,
  user: { sessionVersion: number; status: string },
): boolean {
  return user.status === 'ACTIVE' && session.v === user.sessionVersion
}

export function sessionCookieOptions(ttlMs = SESSION_TTL_MS) {
  return {
    name: SESSION_COOKIE,
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    secure: process.env.NODE_ENV === 'production',
    maxAge: Math.floor(ttlMs / 1000),
  }
}
