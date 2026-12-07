import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Route guards are the server-side gate for every API. These tests mock the
 * session source and database so the guard rules themselves are asserted:
 * a missing session is a 401, a customer is not an admin, a bearer token is
 * authoritative, and an invalid bearer never falls back to a valid cookie.
 */

const mocks = vi.hoisted(() => ({
  currentSession: vi.fn(),
  userFindUnique: vi.fn(),
  authenticate: vi.fn(),
}))

vi.mock('@/lib/db', () => ({
  getPrisma: async () => ({ user: { findUnique: mocks.userFindUnique } }),
}))

vi.mock('@/lib/http', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/http')>()
  return { ...actual, currentSession: mocks.currentSession }
})

vi.mock('@/lib/extension-tokens', () => ({
  authenticateExtensionToken: mocks.authenticate,
}))

import { requireAdmin, requireExtensionUser, requireUser } from '@/lib/tenancy'

const COOKIE_SESSION = { sub: 'cookie-user', v: 0 }

function account(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cookie-user',
    name: 'Cookie User',
    email: 'cookie@example.com',
    role: 'USER',
    status: 'ACTIVE',
    sessionVersion: 0,
    ...overrides,
  }
}

function requestWith(authorization?: string): Request {
  const headers: Record<string, string> = {}
  if (authorization) headers.authorization = authorization
  return new Request('http://localhost/api/answers', { headers })
}

beforeEach(() => {
  mocks.currentSession.mockReset()
  mocks.userFindUnique.mockReset()
  mocks.authenticate.mockReset()
})

describe('session guards', () => {
  it('rejects a request with no session', async () => {
    mocks.currentSession.mockResolvedValue(null)
    await expect(requireUser()).rejects.toMatchObject({ status: 401 })
  })

  it('rejects a session whose account no longer exists', async () => {
    mocks.currentSession.mockResolvedValue(COOKIE_SESSION)
    mocks.userFindUnique.mockResolvedValue(null)
    await expect(requireUser()).rejects.toMatchObject({ status: 401 })
  })

  it('rejects a suspended account even with a current session', async () => {
    mocks.currentSession.mockResolvedValue(COOKIE_SESSION)
    mocks.userFindUnique.mockResolvedValue(account({ status: 'SUSPENDED' }))
    await expect(requireUser()).rejects.toMatchObject({ status: 403 })
  })

  it('rejects a session older than the account version', async () => {
    mocks.currentSession.mockResolvedValue({ sub: 'cookie-user', v: 2 })
    mocks.userFindUnique.mockResolvedValue(account({ sessionVersion: 3 }))
    await expect(requireUser()).rejects.toMatchObject({ status: 401 })
  })

  it('accepts an active account with the current session version', async () => {
    mocks.currentSession.mockResolvedValue(COOKIE_SESSION)
    mocks.userFindUnique.mockResolvedValue(account())
    await expect(requireUser()).resolves.toMatchObject({ id: 'cookie-user' })
  })
})

describe('admin guard', () => {
  it('rejects a customer', async () => {
    mocks.currentSession.mockResolvedValue(COOKIE_SESSION)
    mocks.userFindUnique.mockResolvedValue(account({ role: 'USER' }))
    await expect(requireAdmin()).rejects.toMatchObject({ status: 403 })
  })

  it('accepts an admin', async () => {
    mocks.currentSession.mockResolvedValue(COOKIE_SESSION)
    mocks.userFindUnique.mockResolvedValue(account({ role: 'ADMIN' }))
    await expect(requireAdmin()).resolves.toMatchObject({ role: 'ADMIN' })
  })
})

describe('extension guard', () => {
  it('uses an absent bearer token as the normal cookie path', async () => {
    mocks.currentSession.mockResolvedValue(COOKIE_SESSION)
    mocks.userFindUnique.mockResolvedValue(account())

    await expect(requireExtensionUser(requestWith())).resolves.toMatchObject({
      id: 'cookie-user',
    })
    expect(mocks.authenticate).not.toHaveBeenCalled()
  })

  it('takes the identity from a valid bearer token, not the cookie', async () => {
    mocks.currentSession.mockResolvedValue(COOKIE_SESSION)
    mocks.authenticate.mockResolvedValue(account({ id: 'token-user', email: 'token@example.com' }))

    await expect(requireExtensionUser(requestWith('Bearer cp_ext_valid'))).resolves.toMatchObject({
      id: 'token-user',
    })
    // The cookie account is never even loaded when a token is presented.
    expect(mocks.userFindUnique).not.toHaveBeenCalled()
  })

  it('does not fall back to a valid cookie when the bearer is invalid', async () => {
    mocks.currentSession.mockResolvedValue(COOKIE_SESSION)
    mocks.userFindUnique.mockResolvedValue(account())
    mocks.authenticate.mockResolvedValue(null)

    await expect(requireExtensionUser(requestWith('Bearer cp_ext_bad'))).rejects.toMatchObject({
      status: 401,
    })
  })

  it('treats a non-bearer or empty header as the cookie path', async () => {
    mocks.currentSession.mockResolvedValue(COOKIE_SESSION)
    mocks.userFindUnique.mockResolvedValue(account())
    mocks.authenticate.mockResolvedValue(null)

    await expect(
      requireExtensionUser(requestWith('Basic abc')),
    ).resolves.toMatchObject({ id: 'cookie-user' })
    await expect(requireExtensionUser(requestWith('Bearer '))).resolves.toMatchObject({
      id: 'cookie-user',
    })
  })
})
