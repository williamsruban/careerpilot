import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import {
  extensionCors,
  handle,
  isAllowedOrigin,
  json,
  readJson,
  withExtensionCors,
} from '@/lib/http'
import { requireExtensionUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const schema = z.object({
  host: z.string().min(1).max(200),
  url: z.string().max(2000).optional(),
  filled: z.number().int().min(0).max(200).default(0),
})

const DAY_MS = 86_400_000

/**
 * The rate guard, enforced server-side so the extension cannot talk itself
 * into a bulk run. A fill is recorded as an event; the cap counts events in
 * the last 24 hours.
 */
export async function POST(request: Request) {
  return withExtensionCors(request, () => recordFill(request))
}

async function recordFill(request: Request) {
  return handle(async () => {
    const user = await requireExtensionUser(request)
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const parsed = schema.safeParse(await readJson(request))
    if (!parsed.success) return json({ error: 'Malformed fill request.' }, { status: 400 })

    const db = await getPrisma()
    const capSetting = await db.setting.findUnique({
      where: { userId_key: { userId: user.id, key: 'autofill.dailyCap' } },
    })
    const cap = Number(capSetting?.value ?? '20') || 20

    const since = new Date(Date.now() - DAY_MS)
    const recent = await db.eventLog.findMany({
      where: { userId: user.id, kind: 'autofill.filled', at: { gte: since } },
    })
    const used = recent.reduce((sum, event) => {
      try {
        return sum + (Number((JSON.parse(event.detailJson) as { filled?: number }).filled) || 0)
      } catch {
        return sum
      }
    }, 0)

    if (used + parsed.data.filled > cap) {
      return json(
        {
          allowed: false,
          cap,
          used,
          remaining: Math.max(0, cap - used),
          message: `Daily autofill cap reached (${used}/${cap}). Fill the rest by hand, or raise the cap in Settings.`,
        },
      )
    }

    if (parsed.data.filled > 0) {
      await db.eventLog.create({
        data: {
          userId: user.id,
          kind: 'autofill.filled',
          detailJson: JSON.stringify({ host: parsed.data.host, url: parsed.data.url, filled: parsed.data.filled }),
        },
      })
    }

    return json(
      { allowed: true, cap, used: used + parsed.data.filled, remaining: Math.max(0, cap - used - parsed.data.filled) },
    )
  })
}

export async function OPTIONS(request: Request) {
  return new Response(null, { status: 204, headers: extensionCors(request) })
}
