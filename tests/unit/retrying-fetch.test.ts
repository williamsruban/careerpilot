import { describe, expect, it } from 'vitest'
import { isTransientNetworkError, retryingFetch } from '@/lib/retrying-fetch'

function socketError(code = 'UND_ERR_SOCKET') {
  return Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('closed'), { code }) })
}

describe('isTransientNetworkError', () => {
  it('finds the code in the cause chain', () => {
    expect(isTransientNetworkError(socketError())).toBe(true)
    expect(isTransientNetworkError(new Error('boom'))).toBe(false)
    expect(isTransientNetworkError(Object.assign(new Error('x'), { cause: { code: 'ENOENT' } }))).toBe(false)
  })
})

describe('retryingFetch', () => {
  it('retries a dropped connection and returns the next response', async () => {
    let calls = 0
    const fetcher = retryingFetch(async () => {
      calls += 1
      if (calls < 3) throw socketError()
      return new Response('ok')
    })

    const response = await fetcher('https://db.example')
    expect(await response.text()).toBe('ok')
    expect(calls).toBe(3)
  })

  it('clones a Request before retrying so its body is still readable', async () => {
    let calls = 0
    const fetcher = retryingFetch(async (input) => {
      calls += 1
      const body = await (input as Request).text()
      if (calls === 1) throw socketError()
      return new Response(body)
    })

    const request = new Request('https://db.example', { method: 'POST', body: 'sql' })
    const response = await fetcher(request)
    expect(await response.text()).toBe('sql')
    expect(calls).toBe(2)
  })

  it('does not retry a non-transient error', async () => {
    let calls = 0
    const fetcher = retryingFetch(async () => {
      calls += 1
      throw new Error('bad request')
    })

    await expect(fetcher('https://db.example')).rejects.toThrow('bad request')
    expect(calls).toBe(1)
  })

  it('gives up after the configured attempts', async () => {
    let calls = 0
    const fetcher = retryingFetch(async () => {
      calls += 1
      throw socketError('ECONNRESET')
    }, 2)

    await expect(fetcher('https://db.example')).rejects.toThrow('fetch failed')
    expect(calls).toBe(2)
  })
})
