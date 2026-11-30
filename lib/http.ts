import { cookies } from 'next/headers'
import { readSession, SESSION_COOKIE, type Session } from './auth'

export async function currentSession(): Promise<Session | null> {
  const jar = await cookies()
  return readSession(jar.get(SESSION_COOKIE)?.value)
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** Throws a 401-shaped error. API routes map it in `handle`. */
export async function requireSession(): Promise<Session> {
  const session = await currentSession()
  if (!session) throw new HttpError(401, 'Sign in first.')
  return session
}

export function json(data: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'content-type': 'application/json; charset=utf-8', ...(init?.headers ?? {}) },
  })
}

/**
 * State-changing requests must come from this app or from the extension.
 * A missing Origin (curl, the CLI) is allowed because there is no browser
 * session for an attacker to ride.
 */
export function isAllowedOrigin(request: Request): boolean {
  const origin = request.headers.get('origin')
  if (!origin) return true
  if (origin.startsWith('chrome-extension://') || origin.startsWith('moz-extension://')) return true
  try {
    const target = new URL(request.url)
    return new URL(origin).host === target.host
  } catch {
    return false
  }
}

export const EXTENSION_CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type',
  'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
}

export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, { status: error.status })
    console.error('[careerpilot]', error)
    return json({ error: 'Something went wrong on our side.' }, { status: 500 })
  }
}

/** Reads a JSON body and turns a malformed one into a 400. */
export async function readJson<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T
  } catch {
    throw new HttpError(400, 'Expected a JSON body.')
  }
}
