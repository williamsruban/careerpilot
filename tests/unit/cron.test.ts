import { describe, expect, it } from 'vitest'
import { cronAuthorized } from '@/lib/cron'

function headers(authorization?: string) {
  const map = new Headers()
  if (authorization) map.set('authorization', authorization)
  return map
}

describe('cronAuthorized', () => {
  it('allows an unconfigured secret in development', () => {
    expect(cronAuthorized(headers(), { nodeEnv: 'development' })).toMatchObject({
      ok: true,
      status: 200,
    })
  })

  it('refuses an unconfigured secret in production', () => {
    expect(cronAuthorized(headers(), { nodeEnv: 'production' })).toMatchObject({
      ok: false,
      status: 503,
    })
  })

  it('accepts the configured bearer token', () => {
    expect(
      cronAuthorized(headers('Bearer s3cret-value'), {
        secret: 's3cret-value',
        nodeEnv: 'production',
      }),
    ).toMatchObject({ ok: true })
  })

  it('rejects a missing or wrong token', () => {
    expect(
      cronAuthorized(headers(), { secret: 's3cret-value', nodeEnv: 'production' }),
    ).toMatchObject({ ok: false, status: 401 })
    expect(
      cronAuthorized(headers('Bearer wrong-value'), {
        secret: 's3cret-value',
        nodeEnv: 'production',
      }),
    ).toMatchObject({ ok: false, status: 401 })
  })

  it('rejects a token of a different length without throwing', () => {
    expect(
      cronAuthorized(headers('Bearer short'), {
        secret: 'a-much-longer-secret',
        nodeEnv: 'production',
      }),
    ).toMatchObject({ ok: false, status: 401 })
  })
})
