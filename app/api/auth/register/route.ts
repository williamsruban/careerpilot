import { cookies } from 'next/headers'
import { z } from 'zod'
import { hashPassphrase, issueSession, sessionCookieOptions } from '@/lib/auth'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { rateLimit } from '@/lib/rate-limit'
import { DEFAULT_SEARCHES } from '@/lib/search-defaults'

export const dynamic = 'force-dynamic'

const REGISTER_LIMIT = { limit: 5, windowMs: 60 * 60 * 1000 } as const

const schema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(10, 'Use at least 10 characters.').max(200),
  name: z.string().trim().max(200).optional(),
})

/**
 * Additive customer registration alongside the owner passphrase door.
 *
 * A new account gets a profile row and the three default searches, so the
 * first captured job is scored instead of landing with nothing to match.
 */
export async function POST(request: Request) {
  return handle(async () => {
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const ip =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      'local'

    const limit = rateLimit(`register:${ip}`, REGISTER_LIMIT.limit, REGISTER_LIMIT.windowMs)
    if (!limit.ok) {
      const minutes = Math.ceil(limit.retryAfterMs / 60_000)
      return json(
        { error: `Too many sign-ups from this address. Try again in about ${minutes} minutes.` },
        { status: 429, headers: { 'retry-after': String(Math.ceil(limit.retryAfterMs / 1000)) } },
      )
    }

    const parsed = schema.safeParse(await readJson(request))
    if (!parsed.success) {
      return json(
        { error: parsed.error.issues[0]?.message ?? 'Check your email and password.' },
        { status: 400 },
      )
    }

    const { email, password, name } = parsed.data
    const db = await getPrisma()

    const existing = await db.user.findUnique({ where: { email }, select: { id: true } })
    if (existing) return json({ error: 'That email already has an account.' }, { status: 409 })

    const user = await db.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email,
          name: name || email.split('@')[0],
          passwordHash: hashPassphrase(password),
          role: 'USER',
        },
      })

      await tx.profile.create({
        data: { userId: created.id, email },
      })

      for (const search of DEFAULT_SEARCHES) {
        await tx.searchProfile.create({
          data: {
            userId: created.id,
            name: search.name,
            roleFamily: search.roleFamily,
            keywordsJson: JSON.stringify(search.keywords),
            locationsJson: JSON.stringify(search.locations),
            minScore: 45,
            active: true,
          },
        })
      }

      return created
    })

    const jar = await cookies()
    jar.set({ ...sessionCookieOptions, value: issueSession(user.id) })
    return json({ ok: true }, { status: 201 })
  })
}
