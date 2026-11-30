import { cookies } from 'next/headers'
import { issueSession, sessionCookieOptions, verifyPassphrase } from '@/lib/auth'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { LOGIN_LIMIT, rateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  return handle(async () => {
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const ip =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      'local'

    const limit = rateLimit(`login:${ip}`, LOGIN_LIMIT.limit, LOGIN_LIMIT.windowMs)
    if (!limit.ok) {
      const minutes = Math.ceil(limit.retryAfterMs / 60_000)
      return json(
        { error: `Too many attempts. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.` },
        { status: 429, headers: { 'retry-after': String(Math.ceil(limit.retryAfterMs / 1000)) } },
      )
    }

    const body = await readJson<{ passphrase?: string }>(request)
    if (!body.passphrase || !verifyPassphrase(body.passphrase)) {
      return json({ error: 'Wrong passphrase.' }, { status: 401 })
    }

    const jar = await cookies()
    jar.set({ ...sessionCookieOptions, value: issueSession() })
    return json({ ok: true })
  })
}
