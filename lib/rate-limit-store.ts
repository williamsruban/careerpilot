import type { PrismaClient } from '@/generated/client'
import type { LimitResult } from './rate-limit'

/**
 * Durable rate limiting.
 *
 * The in-memory limiter in lib/rate-limit.ts is fine for a single process, but
 * Vercel runs several instances, so login and registration counters live in the
 * database. The conditional upsert is atomic on SQLite and libSQL: a window
 * either increments within its limit or resets exactly once.
 *
 * Timestamps are written as ISO strings so comparisons are consistent with the
 * text SQLite stores, regardless of the driver adapter.
 */

interface CounterRow {
  count: number | bigint
  resetAt: string
}

export async function rateLimitDb(
  db: PrismaClient,
  key: string,
  limit: number,
  windowMs: number,
  now = new Date(),
): Promise<LimitResult> {
  const nowMs = now.getTime()
  const nowIso = now.toISOString()
  const resetIso = new Date(nowMs + windowMs).toISOString()

  const rows = await db.$queryRaw<CounterRow[]>`
    INSERT INTO "RateLimitBucket" ("key", "count", "resetAt", "updatedAt")
    VALUES (${key}, 1, ${resetIso}, ${nowIso})
    ON CONFLICT("key") DO UPDATE SET
      "count" = CASE
        WHEN "RateLimitBucket"."resetAt" <= ${nowIso} THEN 1
        ELSE "RateLimitBucket"."count" + 1
      END,
      "resetAt" = CASE
        WHEN "RateLimitBucket"."resetAt" <= ${nowIso} THEN ${resetIso}
        ELSE "RateLimitBucket"."resetAt"
      END,
      "updatedAt" = ${nowIso}
    RETURNING "count", "resetAt"
  `

  const row = rows[0]
  if (!row) throw new Error('Rate limit upsert returned no row.')

  const count = Number(row.count)
  const resetsAt = new Date(row.resetAt).getTime()

  if (count > limit) {
    return {
      ok: false,
      remaining: 0,
      retryAfterMs: Math.max(0, resetsAt - nowMs),
    }
  }

  return {
    ok: true,
    remaining: Math.max(0, limit - count),
    retryAfterMs: 0,
  }
}

/** Remove buckets whose window ended long ago. Cheap enough for a cron or admin job. */
export async function pruneRateLimits(db: PrismaClient, before = new Date()): Promise<number> {
  const result = await db.rateLimitBucket.deleteMany({ where: { resetAt: { lt: before } } })
  return result.count
}
