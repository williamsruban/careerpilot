/**
 * A fetch wrapper that retries once or twice when the connection to Turso
 * drops mid-request.
 *
 * Vercel closes idle HTTP connections, and the libSQL HTTP client can see
 * `TypeError: fetch failed` with `UND_ERR_SOCKET` / `ECONNRESET` on the first
 * request after a pause. The query never reached the database in that case, so
 * retrying is safe. A retry that did reach the server is bounded by the
 * statement's own uniqueness/idempotency (ids are generated client-side).
 */

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

const TRANSIENT_CODES = new Set([
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'ETIMEDOUT',
  'EAI_AGAIN',
])

export function isTransientNetworkError(error: unknown): boolean {
  let current: unknown = error
  for (let depth = 0; depth < 4 && current; depth += 1) {
    const code = (current as { code?: unknown }).code
    if (typeof code === 'string' && TRANSIENT_CODES.has(code)) return true
    current = (current as { cause?: unknown }).cause
  }
  return false
}

export function retryingFetch(
  baseFetch: FetchLike = globalThis.fetch.bind(globalThis),
  attempts = 3,
): FetchLike {
  return async (input, init) => {
    let lastError: unknown
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      // fetch() consumes a Request body, so a retry must start from a fresh
      // clone. Passing the original twice fails with "body ... disturbed".
      const target = input instanceof Request ? input.clone() : input
      try {
        return await baseFetch(target, init)
      } catch (error) {
        lastError = error
        if (attempt === attempts || !isTransientNetworkError(error)) throw error
        await new Promise((resolve) => setTimeout(resolve, 50 * 2 ** (attempt - 1)))
      }
    }
    throw lastError
  }
}
