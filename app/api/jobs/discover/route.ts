import { getPrisma } from '@/lib/db'
import { handle, json } from '@/lib/http'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

/**
 * Public, moderated jobs. This is the only listing that crosses accounts; it
 * never returns a private row and never exposes the owner's identity beyond a
 * display name.
 */
export async function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser()
    const url = new URL(request.url)
    const query = url.searchParams.get('q')?.trim().slice(0, 100) ?? ''

    const db = await getPrisma()
    const jobs = await db.jobPosting.findMany({
      where: {
        visibility: 'PUBLIC',
        moderationStatus: 'APPROVED',
        userId: { not: user.id },
        ...(query
          ? {
              OR: [
                { title: { contains: query } },
                { company: { contains: query } },
                { descriptionMd: { contains: query } },
              ],
            }
          : {}),
      },
      orderBy: [{ featured: 'desc' }, { verified: 'desc' }, { capturedAt: 'desc' }],
      take: 60,
      select: {
        id: true,
        title: true,
        company: true,
        location: true,
        workMode: true,
        externalUrl: true,
        postedAt: true,
        featured: true,
        verified: true,
        origin: true,
        user: { select: { name: true } },
      },
    })

    return json({
      jobs: jobs.map((job) => ({
        id: job.id,
        title: job.title,
        company: job.company,
        location: job.location,
        workMode: job.workMode,
        externalUrl: job.externalUrl,
        postedAt: job.postedAt?.toISOString() ?? null,
        featured: job.featured,
        verified: job.verified,
        origin: job.origin,
        sharedBy: job.origin === 'ADMIN' ? 'CareerPilot' : job.user.name,
      })),
    })
  })
}
