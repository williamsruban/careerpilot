import type { JobPosting, PrismaClient } from '@/generated/client'
import { recordAudit } from '@/lib/audit'
import { canonicalUrl, dedupeKeyFor, sourceFromUrl } from '@/lib/capture'
import { HttpError } from '@/lib/http'
import { detectRoleFamily, normalizeLocation } from '@/lib/normalize'

/**
 * Platform job administration.
 *
 * Administrator-created jobs (`origin=ADMIN`) are approved and separate from
 * customer captures. Moderation only changes a customer's job; it never edits
 * the posting text silently.
 */

type Db = PrismaClient

export interface AdminJobView {
  id: string
  title: string
  company: string
  location: string
  source: string
  origin: string
  visibility: string
  moderationStatus: string
  featured: boolean
  verified: boolean
  externalUrl: string | null
  postedAt: string | null
  capturedAt: string
  owner: { id: string; name: string; email: string | null } | null
  createdByAdminId: string | null
}

const JOB_SELECT = {
  id: true,
  title: true,
  company: true,
  location: true,
  source: true,
  origin: true,
  visibility: true,
  moderationStatus: true,
  featured: true,
  verified: true,
  externalUrl: true,
  postedAt: true,
  capturedAt: true,
  createdByAdminId: true,
  user: { select: { id: true, name: true, email: true } },
} as const

interface AdminJobRow {
  id: string
  title: string
  company: string
  location: string
  source: string
  origin: string
  visibility: string
  moderationStatus: string
  featured: boolean
  verified: boolean
  externalUrl: string
  postedAt: Date | null
  capturedAt: Date
  createdByAdminId: string | null
  user: { id: string; name: string; email: string | null }
}

function toView(job: AdminJobRow): AdminJobView {
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    location: job.location,
    source: job.source,
    origin: job.origin,
    visibility: job.visibility,
    moderationStatus: job.moderationStatus,
    featured: job.featured,
    verified: job.verified,
    externalUrl: job.externalUrl,
    postedAt: job.postedAt?.toISOString() ?? null,
    capturedAt: job.capturedAt.toISOString(),
    owner: job.user,
    createdByAdminId: job.createdByAdminId,
  }
}

export interface AdminJobFilter {
  origin?: 'USER' | 'ADMIN' | 'APIFY'
  visibility?: 'PRIVATE' | 'SHARED' | 'PUBLIC'
  moderationStatus?: 'APPROVED' | 'PENDING' | 'REJECTED'
  query?: string
}

export async function listAdminJobs(db: Db, filter: AdminJobFilter = {}): Promise<AdminJobView[]> {
  const query = filter.query?.trim()
  const rows = await db.jobPosting.findMany({
    where: {
      ...(filter.origin ? { origin: filter.origin } : {}),
      ...(filter.visibility ? { visibility: filter.visibility } : {}),
      ...(filter.moderationStatus ? { moderationStatus: filter.moderationStatus } : {}),
      ...(query
        ? {
            OR: [
              { title: { contains: query } },
              { company: { contains: query } },
              { user: { name: { contains: query } } },
            ],
          }
        : {}),
    },
    orderBy: [{ moderationStatus: 'asc' }, { capturedAt: 'desc' }],
    take: 300,
    select: JOB_SELECT,
  })
  return rows.map(toView)
}

export interface AdminJobInput {
  title: string
  company: string
  location?: string
  description?: string
  url?: string
  salaryNote?: string
  visibility?: 'PRIVATE' | 'SHARED' | 'PUBLIC'
  featured?: boolean
  verified?: boolean
}

export async function createAdminJob(
  db: Db,
  actorId: string,
  input: AdminJobInput,
): Promise<JobPosting> {
  const title = input.title.trim()
  const company = input.company.trim()
  if (!title || !company) throw new HttpError(400, 'A title and company are required.')

  const url = input.url?.trim() ?? ''
  const externalUrl = url ? canonicalUrl(url) : ''
  const dedupeKey = dedupeKeyFor({
    url: externalUrl || `admin:${title}:${company}`,
    title,
    company,
  })
  const location = normalizeLocation(input.location ?? '')

  return db.$transaction(async (tx) => {
    const job = await tx.jobPosting.create({
      data: {
        // Platform jobs belong to the administrator who created them but are
        // marked ADMIN so moderation screens and customer listings separate them.
        userId: actorId,
        source: externalUrl ? sourceFromUrl(externalUrl) : 'careerpilot',
        externalUrl,
        dedupeKey,
        title,
        company,
        location: input.location?.trim() ?? '',
        workMode: location.workMode,
        roleFamily: detectRoleFamily(title, input.description ?? ''),
        descriptionMd: input.description?.trim() ?? '',
        salaryNote: input.salaryNote?.trim() || null,
        visibility: input.visibility ?? 'PUBLIC',
        origin: 'ADMIN',
        featured: input.featured ?? false,
        verified: input.verified ?? true,
        moderationStatus: 'APPROVED',
        createdByAdminId: actorId,
      },
    })
    await tx.jobActivity.create({
      data: {
        jobId: job.id,
        actorId,
        kind: 'admin_created',
        detailJson: JSON.stringify({ origin: 'ADMIN' }),
      },
    })
    await recordAudit(tx, {
      actorId,
      action: 'job.created',
      detail: { jobId: job.id, title, company, origin: 'ADMIN' },
    })
    return job
  })
}

export async function updateAdminJob(
  db: Db,
  actorId: string,
  jobId: string,
  input: Partial<AdminJobInput>,
): Promise<JobPosting> {
  return db.$transaction(async (tx) => {
    const job = await tx.jobPosting.findFirst({ where: { id: jobId, origin: 'ADMIN' } })
    if (!job) throw new HttpError(404, 'No admin job with that id.')

    const data: Record<string, unknown> = {}
    if (input.title !== undefined) data.title = input.title.trim()
    if (input.company !== undefined) data.company = input.company.trim()
    if (input.location !== undefined) {
      data.location = input.location.trim()
      data.workMode = normalizeLocation(input.location).workMode
    }
    if (input.description !== undefined) data.descriptionMd = input.description.trim()
    if (input.salaryNote !== undefined) data.salaryNote = input.salaryNote.trim() || null
    if (input.visibility !== undefined) data.visibility = input.visibility
    if (input.featured !== undefined) data.featured = input.featured
    if (input.verified !== undefined) data.verified = input.verified

    const updated = await tx.jobPosting.update({ where: { id: job.id }, data })
    await tx.jobActivity.create({
      data: { jobId: job.id, actorId, kind: 'admin_updated', detailJson: JSON.stringify({ fields: Object.keys(data) }) },
    })
    await recordAudit(tx, {
      actorId,
      action: 'job.updated',
      detail: { jobId: job.id, fields: Object.keys(data) },
    })
    return updated
  })
}

export async function moderateJob(
  db: Db,
  actorId: string,
  jobId: string,
  decision: 'APPROVED' | 'REJECTED',
): Promise<void> {
  await db.$transaction(async (tx) => {
    const job = await tx.jobPosting.findUnique({ where: { id: jobId } })
    if (!job) throw new HttpError(404, 'No such job.')
    await tx.jobPosting.update({
      where: { id: jobId },
      data: {
        moderationStatus: decision,
        // A rejected public job is removed from discovery, not deleted.
        visibility: decision === 'REJECTED' ? 'PRIVATE' : job.visibility,
      },
    })
    await tx.jobActivity.create({
      data: { jobId, actorId, kind: decision === 'APPROVED' ? 'approved' : 'rejected', detailJson: '{}' },
    })
    await recordAudit(tx, {
      actorId,
      action: 'job.moderated',
      detail: { jobId, decision, previous: job.moderationStatus },
    })
    await tx.notification.upsert({
      where: { userId_dedupeKey: { userId: job.userId, dedupeKey: `job-moderated:${jobId}:${decision}` } },
      create: {
        userId: job.userId,
        kind: decision === 'APPROVED' ? 'jobs.approved' : 'jobs.rejected',
        title: decision === 'APPROVED' ? 'Your public job was approved' : 'Your public job was not approved',
        body: `${job.title} at ${job.company}`,
        href: '/jobs',
        dedupeKey: `job-moderated:${jobId}:${decision}`,
      },
      update: {},
    })
  })
}

export async function deleteJob(db: Db, actorId: string, jobId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const job = await tx.jobPosting.findUnique({ where: { id: jobId }, select: { id: true, title: true } })
    if (!job) throw new HttpError(404, 'No such job.')
    await tx.jobPosting.delete({ where: { id: jobId } })
    await recordAudit(tx, {
      actorId,
      action: 'job.deleted',
      detail: { jobId, title: job.title },
    })
  })
}

export async function setJobFlags(
  db: Db,
  actorId: string,
  jobId: string,
  flags: { featured?: boolean; verified?: boolean },
): Promise<void> {
  const job = await db.jobPosting.findUnique({ where: { id: jobId } })
  if (!job) throw new HttpError(404, 'No such job.')
  await db.$transaction(async (tx) => {
    await tx.jobPosting.update({ where: { id: jobId }, data: flags })
    await recordAudit(tx, {
      actorId,
      action: flags.featured !== undefined ? 'job.featured_changed' : 'job.verified_changed',
      detail: { jobId, ...flags },
    })
  })
}

export interface SharingActivityView {
  id: string
  jobId: string
  jobTitle: string
  actor: { id: string; name: string } | null
  kind: string
  detail: Record<string, unknown>
  createdAt: string
}

export async function listSharingActivity(db: Db, limit = 100): Promise<SharingActivityView[]> {
  const rows = await db.jobActivity.findMany({
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(limit, 1), 300),
    include: {
      job: { select: { id: true, title: true } },
      actor: { select: { id: true, name: true } },
    },
  })
  return rows.map((row) => {
    let detail: Record<string, unknown> = {}
    try {
      const parsed = JSON.parse(row.detailJson || '{}')
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) detail = parsed
    } catch {
      // Ignore corrupt history.
    }
    return {
      id: row.id,
      jobId: row.jobId,
      jobTitle: row.job.title,
      actor: row.actor,
      kind: row.kind,
      detail,
      createdAt: row.createdAt.toISOString(),
    }
  })
}
