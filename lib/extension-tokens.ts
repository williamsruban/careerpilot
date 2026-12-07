import { createHash, randomBytes } from 'node:crypto'
import type { PrismaClient, User } from '@/generated/client'
import { HttpError } from './http'

/**
 * Per-device credentials for the browser extension.
 *
 * A dashboard cookie is tied to the browser that signed in; an extension needs
 * its own revocable credential so signing out of the web app, or using the
 * extension on another machine, never exposes another user's rows. The raw
 * token is returned exactly once and only its SHA-256 hash is stored.
 */

export const EXTENSION_TOKEN_PREFIX = 'cp_ext_'
export const MAX_ACTIVE_TOKENS = 10

export interface ExtensionTokenView {
  id: string
  name: string
  createdAt: string
  lastUsedAt: string | null
  expiresAt: string | null
  revokedAt: string | null
}

export function newExtensionToken(): string {
  return `${EXTENSION_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
}

export function hashExtensionToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex')
}

function toView(row: {
  id: string
  name: string
  createdAt: Date
  lastUsedAt: Date | null
  expiresAt: Date | null
  revokedAt: Date | null
}): ExtensionTokenView {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  }
}

export async function listExtensionTokens(
  db: PrismaClient,
  userId: string,
): Promise<ExtensionTokenView[]> {
  const rows = await db.extensionToken.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  })
  return rows.map(toView)
}

/** Creates a token and returns the raw value once. It is never stored. */
export async function issueExtensionToken(
  db: PrismaClient,
  userId: string,
  name: string,
): Promise<{ token: string; view: ExtensionTokenView }> {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, 60) || 'Browser extension'
  const active = await db.extensionToken.count({ where: { userId, revokedAt: null } })
  if (active >= MAX_ACTIVE_TOKENS) {
    throw new HttpError(400, `Revoke an old token first; ${MAX_ACTIVE_TOKENS} active tokens is the limit.`)
  }

  const raw = newExtensionToken()
  const row = await db.extensionToken.create({
    data: {
      userId,
      name: clean,
      tokenHash: hashExtensionToken(raw),
    },
  })
  return { token: raw, view: toView(row) }
}

/** Revokes one of the caller's own tokens. Another user's id answers 404. */
export async function revokeExtensionToken(
  db: PrismaClient,
  userId: string,
  id: string,
): Promise<void> {
  const changed = await db.extensionToken.updateMany({
    where: { id, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  })
  if (changed.count === 0) throw new HttpError(404, 'Token not found.')
}

/**
 * Resolves a bearer token to its active owner. Returns null for an unknown,
 * revoked, expired or suspended account so the caller can return one 401.
 */
export async function authenticateExtensionToken(
  db: PrismaClient,
  raw: string | undefined | null,
  now = new Date(),
): Promise<User | null> {
  if (!raw || !raw.startsWith(EXTENSION_TOKEN_PREFIX) || raw.length < 40) return null

  const row = await db.extensionToken.findUnique({
    where: { tokenHash: hashExtensionToken(raw) },
    include: { user: true },
  })
  if (!row) return null
  if (row.revokedAt) return null
  if (row.expiresAt && row.expiresAt <= now) return null
  if (row.user.status !== 'ACTIVE') return null

  // Last-used is useful for the settings list; a failure here must not deny a
  // request that is otherwise valid.
  await db.extensionToken
    .update({ where: { id: row.id }, data: { lastUsedAt: now } })
    .catch(() => undefined)

  return row.user
}
