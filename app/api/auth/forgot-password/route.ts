import { forgotPasswordSchema } from '@/lib/auth-schemas'
import { issuePasswordReset } from '@/lib/auth-tokens'
import { getPrisma } from '@/lib/db'
import { clientIp, handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { actionEmail, appUrl, sendMail } from '@/lib/mail'
import { rateLimitDb } from '@/lib/rate-limit-store'
import { FORGOT_EMAIL_LIMIT, FORGOT_LIMIT } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

/**
 * Always answers `{ ok: true }`, whether or not the address exists. That keeps
 * the endpoint from becoming an account-enumeration oracle. The per-email
 * bucket is checked silently for the same reason.
 */
export async function POST(request: Request) {
  return handle(async () => {
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const db = await getPrisma()
    const ip = clientIp(request)

    const ipLimit = await rateLimitDb(db, `forgot:${ip}`, FORGOT_LIMIT.limit, FORGOT_LIMIT.windowMs)
    if (!ipLimit.ok) {
      const minutes = Math.ceil(ipLimit.retryAfterMs / 60_000)
      return json(
        { error: `Too many requests. Try again in about ${minutes} minutes.` },
        { status: 429, headers: { 'retry-after': String(Math.ceil(ipLimit.retryAfterMs / 1000)) } },
      )
    }

    const parsed = forgotPasswordSchema.safeParse(await readJson(request))
    if (!parsed.success) {
      return json({ error: 'Enter a valid email address.' }, { status: 400 })
    }

    const { email } = parsed.data
    const emailLimit = await rateLimitDb(
      db,
      `forgot:email:${email}`,
      FORGOT_EMAIL_LIMIT.limit,
      FORGOT_EMAIL_LIMIT.windowMs,
    )

    if (emailLimit.ok) {
      const user = await db.user.findUnique({ where: { email } })
      if (user && user.status === 'ACTIVE') {
        const token = await issuePasswordReset(db, user.id)
        const url = `${appUrl(new URL(request.url).origin)}/reset-password?token=${encodeURIComponent(token)}`
        const mail = actionEmail({
          heading: 'Reset your CareerPilot password',
          body: 'Use the link below to choose a new password. It expires in one hour.',
          label: 'Reset password',
          url,
        })

        try {
          await sendMail({
            to: email,
            subject: 'Reset your CareerPilot password',
            ...mail,
          })
        } catch (error) {
          // Never surface provider details to the caller; the response is the
          // same either way.
          console.error('[careerpilot] password reset email failed', error)
        }
      }
    }

    return json({ ok: true })
  })
}
