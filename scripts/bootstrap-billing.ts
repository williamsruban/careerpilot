/**
 * Creates the billing baseline: one owner user and the plan rows mirrored from
 * lib/billing/plans.ts.
 *
 * Safe to re-run. It never deletes a user, subscription or payment.
 *
 *   npm run db:billing:seed
 *   DATABASE_URL="libsql://..." TURSO_AUTH_TOKEN="..." DB_DRIVER=libsql npm run db:billing:seed
 */
import 'dotenv/config'
import { PrismaClient } from '../generated/client'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { planOffers } from '../lib/billing/plans'
import { ensureBaselineVersion } from '../lib/billing/plan-versions'

const databaseUrl = process.env.DATABASE_URL ?? 'file:./prisma/dev.db'
const driver = process.env.DB_DRIVER ?? 'sqlite'

const adapter =
  driver === 'libsql'
    ? new (await import('@prisma/adapter-libsql')).PrismaLibSql({
        url: databaseUrl,
        authToken: process.env.TURSO_AUTH_TOKEN,
      })
    : new PrismaBetterSqlite3({ url: databaseUrl })

const prisma = new PrismaClient({ adapter } as never)

try {
  const profile = await prisma.profile.findUnique({ where: { id: 'owner' } })

  const owner = await prisma.user.upsert({
    where: { id: 'owner' },
    create: {
      id: 'owner',
      name: profile?.fullName?.trim() || 'Owner',
      // The owner is always a super admin; the role is also implied by the id.
      role: 'SUPER_ADMIN',
    },
    update: {
      name: profile?.fullName?.trim() || 'Owner',
      role: 'SUPER_ADMIN',
    },
  })

  for (const offer of planOffers()) {
    await prisma.plan.upsert({
      where: { key_interval: { key: offer.plan, interval: offer.interval } },
      create: {
        key: offer.plan,
        name: offer.name,
        interval: offer.interval,
        amount: offer.amount,
        currency: offer.currency,
        entitlementsJson: JSON.stringify(offer.entitlements),
      },
      update: {
        name: offer.name,
        amount: offer.amount,
        currency: offer.currency,
        entitlementsJson: JSON.stringify(offer.entitlements),
      },
    })
  }

  const plans = await prisma.plan.findMany({ orderBy: [{ key: 'asc' }, { interval: 'asc' }] })
  console.log(`Owner: ${owner.id} (${owner.role})`)
  for (const plan of plans) {
    // Version 1 freezes the catalogue price so a later admin edit appends a new
    // version instead of silently repricing anyone who already paid.
    const version = await ensureBaselineVersion(prisma as unknown as Parameters<typeof ensureBaselineVersion>[0], plan.id)
    console.log(
      `Plan: ${plan.key}/${plan.interval} ${plan.currency} ${plan.amount / 100} (v${version.version})`,
    )
  }
} finally {
  await prisma.$disconnect()
}
