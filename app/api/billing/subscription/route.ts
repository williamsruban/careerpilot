import { z } from 'zod'
import { cancelSubscription, currentSubscription, expireDueSubscriptions } from '@/lib/billing/lifecycle'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export async function GET() {
  return handle(async () => {
    const user = await requireUser()
    const db = await getPrisma()
    await expireDueSubscriptions(db)
    const [subscription, payments, events] = await Promise.all([
      currentSubscription(db, user.id),
      db.payment.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      db.subscriptionEvent.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ])

    return json({
      subscription,
      payments: payments.map((payment) => ({
        id: payment.id,
        amount: payment.amount,
        currency: payment.currency,
        status: payment.status,
        providerPaymentId: payment.providerPaymentId,
        paidAt: payment.paidAt?.toISOString() ?? null,
        createdAt: payment.createdAt.toISOString(),
      })),
      events: events.map((event) => ({
        id: event.id,
        kind: event.kind,
        detail: safeJson(event.detailJson),
        createdAt: event.createdAt.toISOString(),
      })),
    })
  })
}

const schema = z.object({ cancel: z.literal(true) })

/** A customer can stop the plan; the paid period is never shortened. */
export async function PATCH(request: Request) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })
    const parsed = schema.safeParse(await readJson<unknown>(request))
    if (!parsed.success) return json({ error: 'Nothing to change.' }, { status: 400 })
    const db = await getPrisma()
    const subscription = await cancelSubscription(db, user.id, user.id)
    return json({ ok: true, subscription })
  })
}

function safeJson(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}
