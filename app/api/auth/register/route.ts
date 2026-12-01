import { cookies } from 'next/headers'
import {
  issueSession,
  sessionCookieOptions,
  SESSION_TTL_MS,
} from '@/lib/auth'
import { registerAccount } from '@/lib/auth-accounts'
import { registerSchema } from '@/lib/auth-schemas'
import { issueEmailVerification } from '@/lib/auth-tokens'
import { getPrisma } from '@/lib/db'
import { getEnv } from '@/lib/env'
import { clientIp, handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { actionEmail, appUrl, sendMail } from '@/lib/mail'
import { rateLimitDb } from '@/lib/rate-limit-store'
import { REGISTER_LIMIT } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

/**
 * Public customer registration.
 *
 * The role is always USER; there is no field a client can send to become an
 * admin. When REQUIRE_EMAIL_VERIFICATION is true the account is created
 * unverified, a link is emailed, and no session is issued until the address is
 * confirmed. Otherwise the address is trusted at sign-up.
 */
export async function POST(request: Request) {
  return handle(async () => {
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const db = await getPrisma()
    const ip = clientIp(request)

    const limit = await rateLimitDb(db, `register:${ip}`, REGISTER_LIMIT.limit, REGISTER_LIMIT.windowMs)
    if (!limit.ok) {
      const minutes = Math.ceil(limit.retryAfterMs / 60_000)
      return json(
        { error: `Too many sign-ups from this address. Try again in about ${minutes} minutes.` },
        { status: 429, headers: { 'retry-after': String(Math.ceil(limit.retryAfterMs / 1000)) } },
      )
    }

    const parsed = registerSchema.safeParse(await readJson(request))
    if (!parsed.success) {
      return json(
        { error: parsed.error.issues[0]?.message ?? 'Check the form and try again.' },
        { status: 400 },
      )
    }

    const { name, email, password } = parsed.data
    const requireVerification = getEnv().REQUIRE_EMAIL_VERIFICATION === 'true'

    const user = await registerAccount(db, {
      name,
      email,
      password,
      termsAcceptedAt: new Date(),
      emailVerifiedAt: requireVerification ? null : new Date(),
    })

    if (requireVerification) {
      const token = await issueEmailVerification(db, user.id)
      const url = `${appUrl(new URL(request.url).origin)}/api/auth/verify-email?token=${encodeURIComponent(token)}`
      const mail = actionEmail({
        heading: 'Verify your email',
        body: 'Confirm this address to finish setting up your CareerPilot workspace.',
        label: 'Verify email',
        url,
      })

      try {
        await sendMail({
          to: user.email ?? email,
          subject: 'Verify your CareerPilot email',
          ...mail,
        })
      } catch (error) {
        // The account exists; do not lose it because the mail provider failed.
        // The user can request another link from /verify-email.
        console.error('[careerpilot] verification email failed', error)
      }

      return json({ ok: true, verificationRequired: true }, { status: 201 })
    }

    const jar = await cookies()
    jar.set({
      ...sessionCookieOptions(SESSION_TTL_MS),
      value: issueSession(user.id, { version: user.sessionVersion }),
    })
    return json({ ok: true }, { status: 201 })
  })
}
