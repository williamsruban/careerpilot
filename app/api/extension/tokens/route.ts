import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { issueExtensionToken, listExtensionTokens } from '@/lib/extension-tokens'
import { HttpError, handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { rateLimitDb } from '@/lib/rate-limit-store'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const schema = z.object({ name: z.string().trim().max(60).optional() })

export async function GET() {
  return handle(async () => {
    const user = await requireUser()
    const db = await getPrisma()
    return json({ tokens: await listExtensionTokens(db, user.id) })
  })
}

/**
 * Issues one token. The raw value appears in this response and nowhere else;
 * the database keeps only its hash. This route is deliberately cookie-only, so
 * an extension token cannot mint more tokens.
 */
export async function POST(request: Request) {
  return handle(async () => {
    if (!isAllowedOrigin(request)) throw new HttpError(403, 'Origin not allowed.')
    const user = await requireUser()
    const parsed = schema.safeParse(await readJson<unknown>(request).catch(() => ({})))
    if (!parsed.success) throw new HttpError(400, 'Give the token a short name.')

    const db = await getPrisma()
    const rate = await rateLimitDb(db, `extension-token:${user.id}`, 5, 60 * 60 * 1000)
    if (!rate.ok) throw new HttpError(429, 'Too many token creations. Try again later.')

    const issued = await issueExtensionToken(db, user.id, parsed.data.name ?? 'Browser extension')
    return json(
      {
        token: issued.token,
        tokenView: issued.view,
        warning: 'Copy this token now. It is not shown again.',
      },
      { status: 201 },
    )
  })
}
