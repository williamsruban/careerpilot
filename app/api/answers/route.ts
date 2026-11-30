import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { EXTENSION_CORS, handle, isAllowedOrigin, json, readJson, requireSession } from '@/lib/http'

export const dynamic = 'force-dynamic'

const answersSchema = z.record(z.string(), z.string())

export async function GET() {
  return handle(async () => {
    await requireSession()
    const db = await getPrisma()
    const profile = await db.profile.findUnique({ where: { id: 'owner' } })
    const answers = profile ? (JSON.parse(profile.answersJson || '{}') as Record<string, string>) : {}
    return json({ answers }, { headers: EXTENSION_CORS })
  })
}

export async function PUT(request: Request) {
  return handle(async () => {
    await requireSession()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const parsed = answersSchema.safeParse(await readJson(request))
    if (!parsed.success) return json({ error: 'Answers must be text values.' }, { status: 400 })

    const db = await getPrisma()
    await db.profile.upsert({
      where: { id: 'owner' },
      create: { id: 'owner', answersJson: JSON.stringify(parsed.data) },
      update: { answersJson: JSON.stringify(parsed.data) },
    })

    await db.eventLog.create({ data: { kind: 'answers.saved', detailJson: '{}' } })
    return json({ ok: true, count: Object.keys(parsed.data).length }, { headers: EXTENSION_CORS })
  })
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: EXTENSION_CORS })
}
