import { timingSafeEqual } from 'node:crypto'

/**
 * Authentication for the scheduled alert refresh.
 *
 * Vercel Cron sends `Authorization: Bearer $CRON_SECRET` when the secret is
 * configured. The header alone is not trusted: without a secret, production
 * refuses the request rather than leaving an endpoint that can be triggered by
 * anyone. Development stays open so the route can be exercised locally.
 */

export interface CronAuthResult {
  ok: boolean
  status: number
  reason: string
}

export function cronAuthorized(
  headers: Headers,
  options: { secret?: string; nodeEnv?: string } = {},
): CronAuthResult {
  const secret = options.secret?.trim()
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV

  if (!secret) {
    if (nodeEnv !== 'production') return { ok: true, status: 200, reason: 'development' }
    return { ok: false, status: 503, reason: 'CRON_SECRET is not configured.' }
  }

  const provided = Buffer.from(headers.get('authorization') ?? '')
  const expected = Buffer.from(`Bearer ${secret}`)

  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return { ok: false, status: 401, reason: 'Unauthorized.' }
  }

  return { ok: true, status: 200, reason: 'ok' }
}
