import { resetPasswordWithToken } from '@/lib/auth-accounts'
import { resetPasswordSchema } from '@/lib/auth-schemas'
import { getPrisma } from '@/lib/db'
import { clientIp, handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { rateLimitDb } from '@/lib/rate-limit-store'
import { RESET_LIMIT } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

/**
 * Consume a single-use reset token and replace the password. The sessionVersion
 * bump signs the account out everywhere. The caller is not auto-signed-in; they
 * return to /login with the new password.
 */
export async function POST(request: Request) {
  return handle(async () => {
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const db = await getPrisma()
    const ip = clientIp(request)
    const limit = await rateLimitDb(db, `reset:${ip}`, RESET_LIMIT.limit, RESET_LIMIT.windowMs)
    if (!limit.ok) {
      return json(
        { error: 'Too many attempts. Request a new link and try again later.' },
        { status: 429, headers: { 'retry-after': String(Math.ceil(limit.retryAfterMs / 1000)) } },
      )
    }

    const parsed = resetPasswordSchema.safeParse(await readJson(request))
    if (!parsed.success) {
      return json(
        { error: parsed.error.issues[0]?.message ?? 'Check the form and try again.' },
        { status: 400 },
      )
    }

    await resetPasswordWithToken(db, parsed.data.token, parsed.data.password)
    return json({ ok: true })
  })
}
