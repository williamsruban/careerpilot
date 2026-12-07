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

const answersSchema = z.record(z.string(), z.string())

export async function GET(request: Request) {
  return withExtensionCors(request, () =>
    handle(async () => {
      const user = await requireExtensionUser(request)
      const db = await getPrisma()
      const profile = await db.profile.findUnique({ where: { userId: user.id } })
      const answers = profile ? (JSON.parse(profile.answersJson || '{}') as Record<string, string>) : {}
      return json({ answers })
    }),
  )
}

export async function PUT(request: Request) {
  return withExtensionCors(request, () =>
    handle(async () => {
      const user = await requireExtensionUser(request)
      if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

      const parsed = answersSchema.safeParse(await readJson(request))
      if (!parsed.success) return json({ error: 'Answers must be text values.' }, { status: 400 })

      const db = await getPrisma()
      await db.profile.upsert({
        where: { userId: user.id },
        create: { userId: user.id, answersJson: JSON.stringify(parsed.data) },
        update: { answersJson: JSON.stringify(parsed.data) },
      })

      await db.eventLog.create({ data: { userId: user.id, kind: 'answers.saved', detailJson: '{}' } })
      return json({ ok: true, count: Object.keys(parsed.data).length })
    }),
  )
}

export async function OPTIONS(request: Request) {
  return new Response(null, { status: 204, headers: extensionCors(request) })
}
