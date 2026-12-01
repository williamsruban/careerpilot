import { resendVerificationSchema } from '@/lib/auth-schemas'
import { issueEmailVerification } from '@/lib/auth-tokens'
import { getPrisma } from '@/lib/db'
import { clientIp, handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { actionEmail, appUrl, sendMail } from '@/lib/mail'
import { rateLimitDb } from '@/lib/rate-limit-store'
import { RESEND_EMAIL_LIMIT, RESEND_LIMIT } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

/**
 * Send a fresh verification link. Like forgot-password, the answer is generic
 * so the endpoint does not reveal which addresses have accounts.
 */
export async function POST(request: Request) {
  return handle(async () => {
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const db = await getPrisma()
    const ip = clientIp(request)
    const ipLimit = await rateLimitDb(db, `resend:${ip}`, RESEND_LIMIT.limit, RESEND_LIMIT.windowMs)
    if (!ipLimit.ok) {
      return json(
        { error: 'Too many requests. Try again shortly.' },
        { status: 429, headers: { 'retry-after': String(Math.ceil(ipLimit.retryAfterMs / 1000)) } },
      )
    }

    const parsed = resendVerificationSchema.safeParse(await readJson(request))
    if (!parsed.success) {
      return json({ error: 'Enter a valid email address.' }, { status: 400 })
    }

    const { email } = parsed.data
    const emailLimit = await rateLimitDb(
      db,
      `resend:email:${email}`,
      RESEND_EMAIL_LIMIT.limit,
      RESEND_EMAIL_LIMIT.windowMs,
    )

    if (emailLimit.ok) {
      const user = await db.user.findUnique({ where: { email } })
      if (user && user.status === 'ACTIVE' && !user.emailVerifiedAt) {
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
            to: email,
            subject: 'Verify your CareerPilot email',
            ...mail,
          })
        } catch (error) {
          console.error('[careerpilot] verification email failed', error)
        }
      }
    }

    return json({ ok: true })
  })
}
