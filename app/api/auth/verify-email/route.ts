import { verifyEmailWithToken } from '@/lib/auth-accounts'
import { getPrisma } from '@/lib/db'
import { clientIp, handle } from '@/lib/http'
import { appUrl } from '@/lib/mail'
import { rateLimitDb } from '@/lib/rate-limit-store'
import { VERIFY_LIMIT } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

/**
 * The link in a verification email. It is a browser navigation, so the answer
 * is a redirect to /login with a short status, never JSON.
 */
export async function GET(request: Request) {
  return handle(async () => {
    const db = await getPrisma()
    const base = appUrl(new URL(request.url).origin)
    const ip = clientIp(request)

    const limit = await rateLimitDb(db, `verify:${ip}`, VERIFY_LIMIT.limit, VERIFY_LIMIT.windowMs)
    if (!limit.ok) return Response.redirect(`${base}/login?verify=rate`, 303)

    const token = new URL(request.url).searchParams.get('token') ?? ''
    const user = await verifyEmailWithToken(db, token)

    return Response.redirect(
      `${base}/login?${user ? 'verified=1' : 'verify=invalid'}`,
      303,
    )
  })
}
