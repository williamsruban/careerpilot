import { cookies } from 'next/headers'
import {
  issueSession,
  sessionCookieOptions,
  REMEMBER_TTL_MS,
  SESSION_TTL_MS,
  verifyPassphrase,
} from '@/lib/auth'
import { authenticateWithPassword, markLogin } from '@/lib/auth-accounts'
import { loginSchema } from '@/lib/auth-schemas'
import { getPrisma } from '@/lib/db'
import { getEnv } from '@/lib/env'
import { clientIp, handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { rateLimitDb } from '@/lib/rate-limit-store'
import { LOGIN_EMAIL_LIMIT, LOGIN_LIMIT } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

/**
 * Two doors:
 *   - the owner passphrase, mapped to User(id="owner", role=ADMIN)
 *   - customer email + password
 *
 * A suspended account is refused. When email verification is enforced, an
 * unverified address is refused with a resend hint. "Remember me" extends the
 * cookie from a week to a month.
 */
export async function POST(request: Request) {
  return handle(async () => {
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const db = await getPrisma()
    const ip = clientIp(request)

    const limit = await rateLimitDb(db, `login:${ip}`, LOGIN_LIMIT.limit, LOGIN_LIMIT.windowMs)
    if (!limit.ok) {
      const minutes = Math.ceil(limit.retryAfterMs / 60_000)
      return json(
        { error: `Too many attempts. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.` },
        { status: 429, headers: { 'retry-after': String(Math.ceil(limit.retryAfterMs / 1000)) } },
      )
    }

    const parsed = loginSchema.safeParse(await readJson(request))
    if (!parsed.success) {
      return json(
        { error: parsed.error.issues[0]?.message ?? 'Enter your details and try again.' },
        { status: 400 },
      )
    }

    const body = parsed.data
    const ttlMs = body.rememberMe ? REMEMBER_TTL_MS : SESSION_TTL_MS

    // Owner door: the single passphrase.
    if ('passphrase' in body) {
      if (!verifyPassphrase(body.passphrase)) {
        return json({ error: 'Wrong passphrase.' }, { status: 401 })
      }

      const owner = await db.user.findUnique({ where: { id: 'owner' } })
      if (!owner) {
        return json({ error: 'The owner account is not provisioned.' }, { status: 500 })
      }
      if (owner.status !== 'ACTIVE') {
        return json({ error: 'This account is suspended.' }, { status: 403 })
      }

      await markLogin(db, owner.id)
      const jar = await cookies()
      jar.set({
        ...sessionCookieOptions(ttlMs),
        value: issueSession(owner.id, { version: owner.sessionVersion, ttlMs }),
      })
      return json({ ok: true })
    }

    // Customer door: email + password.
    const emailLimit = await rateLimitDb(
      db,
      `login:email:${body.email}`,
      LOGIN_EMAIL_LIMIT.limit,
      LOGIN_EMAIL_LIMIT.windowMs,
    )
    if (!emailLimit.ok) {
      return json(
        { error: 'Too many attempts for this account. Try again shortly.' },
        { status: 429, headers: { 'retry-after': String(Math.ceil(emailLimit.retryAfterMs / 1000)) } },
      )
    }

    const user = await authenticateWithPassword(db, body.email, body.password)

    if (getEnv().REQUIRE_EMAIL_VERIFICATION === 'true' && !user.emailVerifiedAt) {
      return json(
        {
          error: 'Verify your email before signing in.',
          code: 'EMAIL_UNVERIFIED',
        },
        { status: 403 },
      )
    }

    await markLogin(db, user.id)
    const jar = await cookies()
    jar.set({
      ...sessionCookieOptions(ttlMs),
      value: issueSession(user.id, { version: user.sessionVersion, ttlMs }),
    })
    return json({ ok: true })
  })
}
