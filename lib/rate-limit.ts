/**
 * In-memory, single-process rate limiter. Enough for a personal instance:
 * the point is to stop a script from grinding away at the passphrase, not to
 * survive a distributed attack.
 */
type Bucket = { count: number; resetAt: number }

const buckets = new Map<string, Bucket>()

export interface LimitResult {
  ok: boolean
  remaining: number
  retryAfterMs: number
}

export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): LimitResult {
  const bucket = buckets.get(key)

  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return { ok: true, remaining: limit - 1, retryAfterMs: 0 }
  }

  if (bucket.count >= limit) {
    return { ok: false, remaining: 0, retryAfterMs: bucket.resetAt - now }
  }

  bucket.count += 1
  return { ok: true, remaining: limit - bucket.count, retryAfterMs: 0 }
}

/** Test helper. Never called from application code. */
export function resetRateLimits(): void {
  buckets.clear()
}

export const LOGIN_LIMIT = { limit: 5, windowMs: 15 * 60 * 1000 } as const
export const LOGIN_EMAIL_LIMIT = { limit: 10, windowMs: 15 * 60 * 1000 } as const
export const REGISTER_LIMIT = { limit: 5, windowMs: 60 * 60 * 1000 } as const
export const FORGOT_LIMIT = { limit: 5, windowMs: 60 * 60 * 1000 } as const
export const FORGOT_EMAIL_LIMIT = { limit: 3, windowMs: 60 * 60 * 1000 } as const
export const RESET_LIMIT = { limit: 10, windowMs: 60 * 60 * 1000 } as const
export const RESEND_LIMIT = { limit: 3, windowMs: 15 * 60 * 1000 } as const
export const RESEND_EMAIL_LIMIT = { limit: 3, windowMs: 15 * 60 * 1000 } as const
export const VERIFY_LIMIT = { limit: 20, windowMs: 15 * 60 * 1000 } as const
