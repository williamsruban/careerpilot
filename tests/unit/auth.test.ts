import { describe, expect, it, vi } from 'vitest'

vi.resetModules()

describe('auth', () => {
  it('hashes as colon-separated argon2id, safe for dotenv', async () => {
    const { hashPassphrase } = await import('@/lib/auth')
    const hash = hashPassphrase('correct horse battery staple')
    expect(hash.startsWith('argon2id:v=19:m=')).toBe(true)
    expect(hash).toMatch(/^argon2id:v=19:m=\d+,t=\d+,p=\d+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/)
    // No dollar signs: dotenv-expand would mangle a PHC string.
    expect(hash).not.toContain('$')
    expect(hash.split(':')).toHaveLength(5)
  })

  it('verifies a passphrase against the stored hash and rejects others', async () => {
    const { hashPassphrase } = await import('@/lib/auth')
    const hash = hashPassphrase('a real passphrase')

    process.env.APP_PASSPHRASE_HASH = hash
    vi.resetModules()
    const auth = await import('@/lib/auth')

    expect(auth.verifyPassphrase('a real passphrase')).toBe(true)
    expect(auth.verifyPassphrase('a real passphrasf')).toBe(false)
    expect(auth.verifyPassphrase('')).toBe(false)
  })

  it('rejects a malformed stored hash instead of throwing', async () => {
    process.env.APP_PASSPHRASE_HASH = 'not-a-hash'
    vi.resetModules()
    const auth = await import('@/lib/auth')
    expect(auth.verifyPassphrase('anything')).toBe(false)
  })
})

describe('sessions', () => {
  it('issues and reads back a signed session', async () => {
    const { issueSession, readSession } = await import('@/lib/auth')
    const token = issueSession()
    const session = readSession(token)
    expect(session?.sub).toBe('owner')
    expect(session?.exp).toBeGreaterThan(Date.now())
  })

  it('carries a customer account id in the subject', async () => {
    const { issueSession, readSession } = await import('@/lib/auth')
    const session = readSession(issueSession('clx123abc'))
    expect(session?.sub).toBe('clx123abc')
  })

  it('rejects a subject that is not a plausible user id', async () => {
    const { readSession } = await import('@/lib/auth')
    const payload = Buffer.from(
      JSON.stringify({ sub: 'not a user id!', iat: Date.now(), exp: Date.now() + 999999 }),
    ).toString('base64url')
    // A correctly signed token with a garbage subject is still refused.
    const { issueSession } = await import('@/lib/auth')
    const token = issueSession('owner')
    const signature = token.split('.')[1]
    expect(readSession(`${payload}.${signature}`)).toBeNull()
  })

  it('rejects a tampered token', async () => {
    const { issueSession, readSession } = await import('@/lib/auth')
    const token = issueSession()
    const [payload, signature] = token.split('.')
    const forged = `${Buffer.from(
      JSON.stringify({ sub: 'owner', iat: Date.now(), exp: Date.now() + 999999 }),
    ).toString('base64url')}.${signature}`
    expect(readSession(forged)).toBeNull()
    expect(readSession(`${payload}.${signature}x`)).toBeNull()
  })

  it('rejects an expired session', async () => {
    const { issueSession, readSession } = await import('@/lib/auth')
    const past = Date.now() - 30 * 86_400_000
    const token = issueSession('owner', { now: past })
    expect(readSession(token)).toBeNull()
  })

  it('rejects missing or junk tokens', async () => {
    const { readSession } = await import('@/lib/auth')
    expect(readSession(undefined)).toBeNull()
    expect(readSession(null)).toBeNull()
    expect(readSession('')).toBeNull()
    expect(readSession('a.b.c')).toBeNull()
  })
})
