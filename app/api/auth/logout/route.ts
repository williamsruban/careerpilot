import { cookies } from 'next/headers'
import { SESSION_COOKIE } from '@/lib/auth'
import { handle, json } from '@/lib/http'

export const dynamic = 'force-dynamic'

export async function POST() {
  return handle(async () => {
    const jar = await cookies()
    jar.delete(SESSION_COOKIE)
    return json({ ok: true })
  })
}
