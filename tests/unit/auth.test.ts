import { describe, expect, it, vi } from 'vitest'

vi.resetModules()

describe('auth', () => {
  it('hashes as colon-separated argon2id, safe for dotenv', async () => {
    const { hashPassphrase } = await import('@/lib/auth')
    const hash = hashPassphrase('correct horse battery staple')
    expect(hash.startsWith('argon2id:v=19:m=65536,t=3,p=1:')).toBe(true)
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
    const token = issueSession(past)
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
