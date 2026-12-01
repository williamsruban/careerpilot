import { cookies } from 'next/headers'
import { SESSION_COOKIE } from '@/lib/auth'
import { getPrisma } from '@/lib/db'
import { currentSession, handle, isAllowedOrigin, json } from '@/lib/http'

export const dynamic = 'force-dynamic'

/**
 * Clear the current cookie. With `{ all: true }` also bump the account's
 * sessionVersion, which invalidates every other token for that user.
 */
export async function POST(request: Request) {
  return handle(async () => {
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const body = (await request.json().catch(() => ({}))) as { all?: boolean }
    const session = await currentSession()

    if (body.all && session) {
      const db = await getPrisma()
      await db.user
        .update({
          where: { id: session.sub },
          data: { sessionVersion: { increment: 1 } },
        })
        .catch(() => {
          // The account may already be gone; clearing the cookie is enough.
        })
    }

    const jar = await cookies()
    jar.delete(SESSION_COOKIE)
    return json({ ok: true })
  })
}
