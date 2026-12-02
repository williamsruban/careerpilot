import { InterviewStudio, type InterviewPackView } from '@/components/InterviewStudio'
import { PageHead } from '@/components/ui'
import { entitlementsForUser, getUsage } from '@/lib/billing/usage'
import { getPrisma } from '@/lib/db'
import { requirePageUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

export default async function InterviewPage({
  searchParams,
}: {
  searchParams: Promise<{ jobId?: string }>
}) {
  const user = await requirePageUser()
  const { jobId } = await searchParams
  const db = await getPrisma()

  const [{ plan }, usage, jobs, packs] = await Promise.all([
    entitlementsForUser(db, user.id),
    getUsage(db, user.id, 'interview_prep'),
    db.jobPosting.findMany({
      where: { userId: user.id },
      select: { id: true, title: true, company: true },
      orderBy: { capturedAt: 'desc' },
      take: 60,
    }),
    db.interviewPack.findMany({
      where: { userId: user.id },
      include: { job: { select: { title: true, company: true } } },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
  ])

  const views: InterviewPackView[] = packs.map((pack) => ({
    id: pack.id,
    roleFamily: pack.roleFamily,
    jobTitle: pack.job?.title ?? null,
    company: pack.job?.company ?? null,
    createdAt: pack.createdAt.toISOString(),
    questions: JSON.parse(pack.questionsJson || '[]') as InterviewPackView['questions'],
  }))

  // A link from a job page may point at a job the user no longer owns.
  const defaultJobId = jobId && jobs.some((job) => job.id === jobId) ? jobId : undefined

  return (
    <>
      <PageHead
        kicker={`${usage.used} of ${usage.limit} packs used this month`}
        title="Interview prep"
        sub="A fixed question bank per role family, pointed at the job you are actually chasing and the answers you already wrote down."
      />

      <InterviewStudio
        jobs={jobs}
        packs={views}
        used={usage.used}
        limit={usage.limit}
        plan={plan}
        defaultJobId={defaultJobId}
      />
    </>
  )
}
