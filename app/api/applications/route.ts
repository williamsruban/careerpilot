import { z } from 'zod'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { requireUser } from '@/lib/tenancy'
import { PIPELINE_STAGES, nextActionFor, type Stage } from '@/lib/reminders'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  jobId: z.string().min(1),
  status: z.enum(PIPELINE_STAGES).optional(),
  resumeVariantId: z.string().optional(),
})

export async function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const body = await readJson(request)
    const parsed = createSchema.safeParse(body)
    if (!parsed.success) return json({ error: 'Missing job.' }, { status: 400 })

    const db = await getPrisma()
    const status = (parsed.data.status ?? 'PREPARING') as Stage

    const job = await db.jobPosting.findFirst({
      where: { id: parsed.data.jobId, userId: user.id },
      select: { id: true },
    })
    if (!job) return json({ error: 'No such job.' }, { status: 404 })

    const application = await db.application.upsert({
      where: { jobId: parsed.data.jobId },
      create: {
        userId: user.id,
        jobId: parsed.data.jobId,
        status,
        resumeVariantId: parsed.data.resumeVariantId,
        nextActionAt: nextActionFor(status),
      },
      update: { status },
    })

    await db.eventLog.create({
      data: {
        userId: user.id,
        kind: 'application.created',
        detailJson: JSON.stringify({ applicationId: application.id }),
      },
    })

    return json(application, { status: 201 })
  })
}

export async function GET() {
  return handle(async () => {
    const user = await requireUser()
    const db = await getPrisma()
    const applications = await db.application.findMany({
      where: { userId: user.id },
      include: { job: true },
      orderBy: { updatedAt: 'desc' },
    })
    return json(applications)
  })
}
