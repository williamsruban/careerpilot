import type { JobPosting, PrismaClient } from '@/generated/client'
import { dedupeKeyFor, sourceFromUrl } from '@/lib/capture'
import { HttpError } from '@/lib/http'

/**
 * Job sharing and permissions.
 *
 * A job is always owned by exactly one user. Sharing never moves it: it grants
 * read access through `JobPermission`, and a recipient who wants to track the
 * role gets their own copy (`sharedFromJobId`) so their scores and application
 * stay private. Public jobs are discoverable only after moderation approves
 * them; an administrator's platform job is approved on creation.
 */

type Db = PrismaClient

export interface ShareInput {
  granteeId?: string
  granteeEmail?: string
  note?: string
}

export async function canViewJob(
  db: Db,
  job: Pick<JobPosting, 'id' | 'userId' | 'visibility' | 'moderationStatus'>,
  viewerId: string,
): Promise<boolean> {
  if (job.userId === viewerId) return true
  if (job.visibility === 'PUBLIC' && job.moderationStatus === 'APPROVED') return true
  if (job.visibility === 'SHARED') {
    const permission = await db.jobPermission.findFirst({
      where: { jobId: job.id, granteeId: viewerId, status: 'ACTIVE' },
      select: { id: true },
    })
    return permission !== null
  }
  return false
}

async function activity(
  db: Pick<Db, 'jobActivity'>,
  jobId: string,
  actorId: string | null,
  kind: string,
  detail: Record<string, unknown> = {},
): Promise<void> {
  await db.jobActivity.create({
    data: { jobId, actorId, kind, detailJson: JSON.stringify(detail) },
  })
}

async function notify(
  db: Pick<Db, 'notification'>,
  userId: string,
  input: { kind: string; title: string; body: string; href: string; dedupeKey: string },
): Promise<void> {
  await db.notification.upsert({
    where: { userId_dedupeKey: { userId, dedupeKey: input.dedupeKey } },
    create: { userId, ...input },
    update: {},
  })
}

async function ownedJob(db: Db, ownerId: string, jobId: string): Promise<JobPosting> {
  const job = await db.jobPosting.findFirst({ where: { id: jobId, userId: ownerId } })
  if (!job) throw new HttpError(404, 'No such job.')
  return job
}

async function resolveGrantee(db: Db, input: ShareInput) {
  if (input.granteeId) {
    const user = await db.user.findUnique({
      where: { id: input.granteeId },
      select: { id: true, name: true, email: true, status: true },
    })
    if (!user) throw new HttpError(404, 'That account does not exist.')
    return user
  }
  const email = (input.granteeEmail ?? '').trim().toLowerCase()
  if (!email) throw new HttpError(400, 'Enter the email of the person to share with.')
  const user = await db.user.findFirst({
    where: { email },
    select: { id: true, name: true, email: true, status: true },
  })
  if (!user) throw new HttpError(404, 'No account uses that email. Ask them to sign up first.')
  return user
}

/** Grant one account read access to a job. Re-sharing revives a revoked grant. */
export async function shareJob(
  db: Db,
  ownerId: string,
  jobId: string,
  input: ShareInput,
): Promise<{ permissionId: string; granteeId: string }> {
  const job = await ownedJob(db, ownerId, jobId)
  const grantee = await resolveGrantee(db, input)
  if (grantee.id === ownerId) throw new HttpError(400, 'You already own this job.')
  if (grantee.status !== 'ACTIVE') throw new HttpError(409, 'That account is not active.')

  return db.$transaction(async (tx) => {
    const permission = await tx.jobPermission.upsert({
      where: { jobId_granteeId: { jobId: job.id, granteeId: grantee.id } },
      create: {
        jobId: job.id,
        ownerId,
        granteeId: grantee.id,
        grantedById: ownerId,
        status: 'ACTIVE',
        note: input.note?.slice(0, 400) ?? null,
      },
      update: {
        status: 'ACTIVE',
        grantedById: ownerId,
        note: input.note?.slice(0, 400) ?? null,
        updatedAt: new Date(),
      },
    })
    if (job.visibility === 'PRIVATE') {
      await tx.jobPosting.update({ where: { id: job.id }, data: { visibility: 'SHARED' } })
    }
    await activity(tx, job.id, ownerId, 'shared', {
      granteeId: grantee.id,
      note: input.note ?? null,
    })
    await notify(tx, grantee.id, {
      kind: 'jobs.shared',
      title: 'A job was shared with you',
      body: `${job.title} at ${job.company}`,
      href: '/shared-jobs',
      dedupeKey: `job-shared:${job.id}:${permission.updatedAt.toISOString()}`,
    })
    return { permissionId: permission.id, granteeId: grantee.id }
  })
}

export async function revokeJobShare(
  db: Db,
  ownerId: string,
  jobId: string,
  granteeId: string,
): Promise<void> {
  const job = await ownedJob(db, ownerId, jobId)
  await db.$transaction(async (tx) => {
    const permission = await tx.jobPermission.findFirst({
      where: { jobId: job.id, granteeId, status: 'ACTIVE' },
    })
    if (!permission) throw new HttpError(404, 'There is no active share to revoke.')
    await tx.jobPermission.update({
      where: { id: permission.id },
      data: { status: 'REVOKED' },
    })
    await activity(tx, job.id, ownerId, 'revoked', { granteeId })
    const remaining = await tx.jobPermission.count({
      where: { jobId: job.id, status: 'ACTIVE' },
    })
    if (remaining === 0 && job.visibility === 'SHARED') {
      await tx.jobPosting.update({ where: { id: job.id }, data: { visibility: 'PRIVATE' } })
    }
    await notify(tx, granteeId, {
      kind: 'jobs.revoked',
      title: 'A shared job was removed',
      body: `${job.title} at ${job.company} is no longer shared with you.`,
      href: '/shared-jobs',
      dedupeKey: `job-revoked:${job.id}:${Date.now()}`,
    })
  })
}

export async function requestJobAccess(
  db: Db,
  requesterId: string,
  jobId: string,
  message?: string,
): Promise<{ requestId: string }> {
  const job = await db.jobPosting.findUnique({ where: { id: jobId } })
  if (!job) throw new HttpError(404, 'No such job.')
  if (job.userId === requesterId) throw new HttpError(400, 'You already own this job.')
  if (await canViewJob(db, job, requesterId)) {
    throw new HttpError(409, 'You already have access to this job.')
  }

  const pending = await db.jobAccessRequest.findFirst({
    where: { jobId, requesterId, status: 'PENDING' },
    select: { id: true },
  })
  if (pending) return { requestId: pending.id }

  return db.$transaction(async (tx) => {
    const request = await tx.jobAccessRequest.create({
      data: {
        jobId,
        requesterId,
        ownerId: job.userId,
        message: message?.slice(0, 500) ?? null,
      },
    })
    await activity(tx, jobId, requesterId, 'requested', { requestId: request.id })
    await notify(tx, job.userId, {
      kind: 'jobs.access_requested',
      title: 'Someone asked for access',
      body: `${job.title} at ${job.company}`,
      href: '/jobs/shared',
      dedupeKey: `job-request:${request.id}`,
    })
    return { requestId: request.id }
  })
}

export async function decideAccessRequest(
  db: Db,
  ownerId: string,
  requestId: string,
  approve: boolean,
): Promise<{ permissionId: string | null }> {
  return db.$transaction(async (tx) => {
    const request = await tx.jobAccessRequest.findFirst({
      where: { id: requestId, ownerId, status: 'PENDING' },
      include: { job: true },
    })
    if (!request) throw new HttpError(404, 'No pending request with that id.')

    const now = new Date()
    await tx.jobAccessRequest.update({
      where: { id: request.id },
      data: {
        status: approve ? 'APPROVED' : 'REJECTED',
        decidedById: ownerId,
        decidedAt: now,
      },
    })

    let permissionId: string | null = null
    if (approve) {
      const permission = await tx.jobPermission.upsert({
        where: { jobId_granteeId: { jobId: request.jobId, granteeId: request.requesterId } },
        create: {
          jobId: request.jobId,
          ownerId,
          granteeId: request.requesterId,
          grantedById: ownerId,
          status: 'ACTIVE',
          note: request.message,
        },
        update: { status: 'ACTIVE', grantedById: ownerId, updatedAt: now },
      })
      permissionId = permission.id
      if (request.job.visibility === 'PRIVATE') {
        await tx.jobPosting.update({
          where: { id: request.jobId },
          data: { visibility: 'SHARED' },
        })
      }
    }

    await activity(tx, request.jobId, ownerId, approve ? 'approved' : 'rejected', {
      requestId: request.id,
      requesterId: request.requesterId,
    })
    await notify(tx, request.requesterId, {
      kind: approve ? 'jobs.access_approved' : 'jobs.access_rejected',
      title: approve ? 'Access approved' : 'Access declined',
      body: `${request.job.title} at ${request.job.company}`,
      href: '/shared-jobs',
      dedupeKey: `job-request-decision:${request.id}`,
    })
    return { permissionId }
  })
}

/**
 * Save a shared/public job into the recipient's own list. Keeping a copy means
 * scoring, applications and tailoring keep working without ever writing to the
 * owner's row.
 */
export async function saveSharedJob(db: Db, recipientId: string, jobId: string): Promise<JobPosting> {
  const job = await db.jobPosting.findUnique({ where: { id: jobId } })
  if (!job) throw new HttpError(404, 'No such job.')
  if (job.userId === recipientId) return job
  if (!(await canViewJob(db, job, recipientId))) {
    throw new HttpError(403, 'This job is not shared with you.')
  }

  const dedupeKey = dedupeKeyFor({
    url: job.externalUrl || `shared:${job.id}`,
    title: job.title,
    company: job.company,
  })

  return db.$transaction(async (tx) => {
    const existing = await tx.jobPosting.findUnique({
      where: { userId_dedupeKey: { userId: recipientId, dedupeKey } },
    })
    if (existing) return existing

    const copy = await tx.jobPosting.create({
      data: {
        userId: recipientId,
        source: job.source || sourceFromUrl(job.externalUrl ?? ''),
        externalUrl: job.externalUrl,
        dedupeKey,
        title: job.title,
        company: job.company,
        location: job.location,
        workMode: job.workMode,
        roleFamily: job.roleFamily,
        descriptionMd: job.descriptionMd,
        salaryNote: job.salaryNote,
        postedAt: job.postedAt,
        rawJson: job.rawJson,
        visibility: 'PRIVATE',
        origin: 'USER',
        moderationStatus: 'APPROVED',
        sharedFromJobId: job.id,
      },
    })
    await activity(tx, job.id, recipientId, 'saved_by', { recipientId, copyId: copy.id })
    return copy
  })
}

export interface SharedJobView {
  jobId: string
  title: string
  company: string
  location: string
  externalUrl: string | null
  postedAt: string | null
  ownerName: string
  note: string | null
  savedId: string | null
}

export async function listSharedWithUser(db: Db, userId: string): Promise<SharedJobView[]> {
  const permissions = await db.jobPermission.findMany({
    where: { granteeId: userId, status: 'ACTIVE' },
    include: {
      job: { include: { user: { select: { name: true } } } },
    },
    orderBy: { updatedAt: 'desc' },
    take: 200,
  })

  const groups = await Promise.all(
    permissions.map(async (permission) => {
      const dedupeKey = dedupeKeyFor({
        url: permission.job.externalUrl || `shared:${permission.job.id}`,
        title: permission.job.title,
        company: permission.job.company,
      })
      const saved = await db.jobPosting.findUnique({
        where: { userId_dedupeKey: { userId, dedupeKey } },
        select: { id: true },
      })
      return {
        jobId: permission.job.id,
        title: permission.job.title,
        company: permission.job.company,
        location: permission.job.location,
        externalUrl: permission.job.externalUrl,
        postedAt: permission.job.postedAt?.toISOString() ?? null,
        ownerName: permission.job.user.name,
        note: permission.note,
        savedId: saved?.id ?? null,
      }
    }),
  )
  return groups
}

export async function listSharedByUser(db: Db, ownerId: string) {
  return db.jobPermission.findMany({
    where: { ownerId },
    include: {
      job: { select: { id: true, title: true, company: true, visibility: true } },
      grantee: { select: { id: true, name: true, email: true } },
    },
    orderBy: { updatedAt: 'desc' },
    take: 200,
  })
}

export async function listAccessRequests(db: Db, ownerId: string) {
  return db.jobAccessRequest.findMany({
    where: { ownerId },
    include: {
      job: { select: { id: true, title: true, company: true } },
      requester: { select: { id: true, name: true, email: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  })
}
