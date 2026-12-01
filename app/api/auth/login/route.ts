import { cookies } from 'next/headers'
import { issueSession, sessionCookieOptions, verifyPassphrase, verifyPasswordHash } from '@/lib/auth'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { LOGIN_LIMIT, rateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

/** A real-looking hash so a missing account costs the same argon2 work. */
const DUMMY_HASH =
  'argon2id:v=19:m=65536,t=3,p=1:AAAAAAAAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

interface LoginBody {
  passphrase?: string
  email?: string
  password?: string
}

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

    const body = await readJson<LoginBody>(request)

    // Customer door: email + password.
    if (body.email !== undefined || body.password !== undefined) {
      const email = body.email?.trim().toLowerCase() ?? ''
      const password = body.password ?? ''
      if (!email || !password) return json({ error: 'Enter your email and password.' }, { status: 400 })

      const db = await getPrisma()
      const user = await db.user.findUnique({ where: { email } })
      const ok = verifyPasswordHash(user?.passwordHash ?? DUMMY_HASH, password)
      if (!user || !ok) return json({ error: 'Wrong email or password.' }, { status: 401 })

      const jar = await cookies()
      jar.set({ ...sessionCookieOptions, value: issueSession(user.id) })
      return json({ ok: true })
    }

    // Owner door: the single passphrase.
    if (!body.passphrase || !verifyPassphrase(body.passphrase)) {
      return json({ error: 'Wrong passphrase.' }, { status: 401 })
    }

    const jar = await cookies()
    jar.set({ ...sessionCookieOptions, value: issueSession('owner') })
    return json({ ok: true })
  })
}
