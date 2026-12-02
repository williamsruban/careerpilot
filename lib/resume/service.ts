import type { PrismaClient, ResumeVariant } from '@/generated/client'
import type { Entitlements, PlanKey } from '@/lib/billing/plans'
import { HttpError } from '@/lib/http'
import { normalizeResumeText, parseResumeText, RESUME_MAX_CHARS } from './parse'

/**
 * Resume variant lifecycle. Every function takes the verified user id; there is
 * no path that reads an id from the request body.
 */

export const RESUME_NAME_MAX = 120
export const RESUME_CONTENT_MIN = 40

function upgradeError(plan: PlanKey, used: number, limit: number): HttpError {
  return new HttpError(402, `${limit} resume profiles is the ${plan} limit. Delete one to add another.`, {
    code: 'UPGRADE_REQUIRED',
    feature: 'resume_profiles',
    plan,
    used,
    limit,
  })
}

/**
 * Cheap pre-flight check for the upload route: refuse before reading and
 * parsing a 5 MB file. The transaction in `createResumeVariant` still re-checks
 * the count, so two concurrent uploads cannot both slip through.
 */
export async function assertResumeSlot(
  db: PrismaClient,
  userId: string,
  plan: PlanKey,
  entitlements: Entitlements,
): Promise<void> {
  const used = await db.resumeVariant.count({ where: { userId } })
  if (used >= entitlements.resumeProfiles) {
    throw upgradeError(plan, used, entitlements.resumeProfiles)
  }
}

export interface CreateResumeInput {
  name: string
  content: string
  sourceFilename?: string | null
  isDefault?: boolean
}

export async function createResumeVariant(
  db: PrismaClient,
  userId: string,
  plan: PlanKey,
  entitlements: Entitlements,
  input: CreateResumeInput,
): Promise<ResumeVariant> {
  const name = input.name.trim()
  const content = normalizeResumeText(input.content)

  if (name.length < 2 || name.length > RESUME_NAME_MAX) {
    throw new HttpError(400, `Give the resume a name of 2 to ${RESUME_NAME_MAX} characters.`)
  }
  if (content.length < RESUME_CONTENT_MIN) {
    throw new HttpError(400, 'That resume is too short to parse. Add the full text and try again.')
  }
  if (content.length > RESUME_MAX_CHARS) {
    throw new HttpError(413, 'That resume is too long. Trim it to 200,000 characters.')
  }

  const parsed = parseResumeText(content)

  return db.$transaction(async (tx) => {
    const used = await tx.resumeVariant.count({ where: { userId } })
    if (used >= entitlements.resumeProfiles) {
      throw upgradeError(plan, used, entitlements.resumeProfiles)
    }

    const makeDefault = input.isDefault === true || used === 0
    if (makeDefault) {
      await tx.resumeVariant.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } })
    }

    return tx.resumeVariant.create({
      data: {
        userId,
        name,
        contentMd: content,
        sourceFilename: input.sourceFilename?.slice(0, 200) ?? null,
        parsedJson: JSON.stringify(parsed),
        tagsJson: JSON.stringify(parsed.skills.slice(0, 10)),
        isDefault: makeDefault,
      },
    })
  })
}

export interface UpdateResumeInput {
  name?: string
  content?: string
  isDefault?: boolean
}

export async function updateResumeVariant(
  db: PrismaClient,
  userId: string,
  id: string,
  input: UpdateResumeInput,
): Promise<ResumeVariant> {
  return db.$transaction(async (tx) => {
    const variant = await tx.resumeVariant.findFirst({ where: { id, userId } })
    if (!variant) throw new HttpError(404, 'No such resume.')

    const data: {
      name?: string
      contentMd?: string
      parsedJson?: string
      tagsJson?: string
      isDefault?: boolean
    } = {}

    if (input.name !== undefined) {
      const name = input.name.trim()
      if (name.length < 2 || name.length > RESUME_NAME_MAX) {
        throw new HttpError(400, `Give the resume a name of 2 to ${RESUME_NAME_MAX} characters.`)
      }
      data.name = name
    }

    if (input.content !== undefined) {
      const content = normalizeResumeText(input.content)
      if (content.length < RESUME_CONTENT_MIN || content.length > RESUME_MAX_CHARS) {
        throw new HttpError(400, 'The resume text must be between 40 and 200,000 characters.')
      }
      const parsed = parseResumeText(content)
      data.contentMd = content
      data.parsedJson = JSON.stringify(parsed)
      data.tagsJson = JSON.stringify(parsed.skills.slice(0, 10))
    }

    if (input.isDefault === true) {
      await tx.resumeVariant.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } })
      data.isDefault = true
    } else if (input.isDefault === false) {
      data.isDefault = false
    }

    return tx.resumeVariant.update({ where: { id: variant.id }, data })
  })
}

export async function deleteResumeVariant(
  db: PrismaClient,
  userId: string,
  id: string,
): Promise<void> {
  await db.$transaction(async (tx) => {
    const variant = await tx.resumeVariant.findFirst({ where: { id, userId } })
    if (!variant) throw new HttpError(404, 'No such resume.')

    await tx.resumeVariant.delete({ where: { id: variant.id } })

    if (variant.isDefault) {
      const next = await tx.resumeVariant.findFirst({
        where: { userId },
        orderBy: { createdAt: 'asc' },
      })
      if (next) await tx.resumeVariant.update({ where: { id: next.id }, data: { isDefault: true } })
    }
  })
}

export interface ResumeSummary {
  id: string
  name: string
  isDefault: boolean
  sourceFilename: string | null
  createdAt: string
  updatedAt: string
  contentMd: string
  parsed: ReturnType<typeof parseResumeText>
}

export function summarizeVariant(variant: ResumeVariant): ResumeSummary {
  let parsed: ReturnType<typeof parseResumeText>
  try {
    parsed = JSON.parse(variant.parsedJson) as ReturnType<typeof parseResumeText>
  } catch {
    parsed = parseResumeText(variant.contentMd)
  }

  return {
    id: variant.id,
    name: variant.name,
    isDefault: variant.isDefault,
    sourceFilename: variant.sourceFilename,
    createdAt: variant.createdAt.toISOString(),
    updatedAt: variant.updatedAt.toISOString(),
    contentMd: variant.contentMd,
    parsed,
  }
}
