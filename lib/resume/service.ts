import { randomUUID } from 'node:crypto'
import type { PrismaClient, ResumeVariant } from '@/generated/client'
import type { Entitlements, PlanKey } from '@/lib/billing/plans'
import { HttpError } from '@/lib/http'
import { normalizeResumeText, parseResumeText, RESUME_MAX_CHARS } from './parse'

/**
 * Resume variant lifecycle. Every function takes the verified user id; there is
 * no path that reads an id from the request body.
 *
 * A "profile" is a resume group (theme), and a group has immutable versions.
 * Re-uploading an updated CV appends a version instead of overwriting the file
 * the customer already sent to an employer. Plan limits count groups, not
 * versions, so keeping history is never charged twice.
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

/** Number of distinct resume themes (older rows without a group count as one). */
async function groupCount(db: Pick<PrismaClient, 'resumeVariant'>, userId: string): Promise<number> {
  const rows = await db.resumeVariant.findMany({
    where: { userId },
    select: { id: true, groupId: true },
  })
  return new Set(rows.map((row) => row.groupId ?? row.id)).size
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
  groupId?: string | null,
): Promise<void> {
  // Adding a version to an existing theme does not consume another profile.
  if (groupId) {
    const existing = await db.resumeVariant.findFirst({ where: { userId, groupId }, select: { id: true } })
    if (existing) return
  }
  const used = await groupCount(db, userId)
  if (used >= entitlements.resumeProfiles) {
    throw upgradeError(plan, used, entitlements.resumeProfiles)
  }
}

export interface ResumeFilePayload {
  bytes: Uint8Array
  mimeType: string
  sha256: string
}

export interface CreateResumeInput {
  name: string
  content: string
  sourceFilename?: string | null
  isDefault?: boolean
  /** Append to this existing theme instead of creating a new profile. */
  groupId?: string | null
  file?: ResumeFilePayload | null
}

export function normalizeSkill(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ')
}

async function writeSkills(
  tx: Pick<PrismaClient, 'resumeSkill'>,
  resumeVariantId: string,
  skills: string[],
  source: 'parsed' | 'manual',
): Promise<void> {
  await tx.resumeSkill.deleteMany({ where: { resumeVariantId, source } })
  const seen = new Set<string>()
  for (const skill of skills) {
    const name = skill.trim()
    const normalized = normalizeSkill(name)
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    await tx.resumeSkill.upsert({
      where: { resumeVariantId_normalized: { resumeVariantId, normalized } },
      create: { resumeVariantId, name, normalized, source },
      update: { name, source },
    })
  }
}

function validate(name: string, content: string): void {
  if (name.length < 2 || name.length > RESUME_NAME_MAX) {
    throw new HttpError(400, `Give the resume a name of 2 to ${RESUME_NAME_MAX} characters.`)
  }
  if (content.length < RESUME_CONTENT_MIN) {
    throw new HttpError(400, 'That resume is too short to parse. Add the full text and try again.')
  }
  if (content.length > RESUME_MAX_CHARS) {
    throw new HttpError(413, 'That resume is too long. Trim it to 200,000 characters.')
  }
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
  validate(name, content)
  const parsed = parseResumeText(content)
  const requestedGroup = input.groupId?.trim() || null

  return db.$transaction(async (tx) => {
    if (requestedGroup) {
      const belongs = await tx.resumeVariant.findFirst({
        where: { userId, groupId: requestedGroup },
        select: { id: true },
      })
      if (!belongs) throw new HttpError(404, 'No such resume profile.')
    } else {
      const used = await groupCount(tx as unknown as PrismaClient, userId)
      if (used >= entitlements.resumeProfiles) {
        throw upgradeError(plan, used, entitlements.resumeProfiles)
      }
    }

    const groupId = requestedGroup ?? randomUUID()
    const latest = await tx.resumeVariant.findFirst({
      where: { userId, groupId },
      orderBy: { version: 'desc' },
      select: { version: true },
    })
    const version = (latest?.version ?? 0) + 1
    const makeDefault = input.isDefault === true || (await tx.resumeVariant.count({ where: { userId } })) === 0
    if (makeDefault) {
      await tx.resumeVariant.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } })
    }

    const variant = await tx.resumeVariant.create({
      data: {
        userId,
        name,
        contentMd: content,
        groupId,
        version,
        sourceFilename: input.sourceFilename?.slice(0, 200) ?? null,
        parsedJson: JSON.stringify(parsed),
        tagsJson: JSON.stringify(parsed.skills.slice(0, 10)),
        isDefault: makeDefault,
      },
    })

    if (input.file) {
      await tx.resumeFile.create({
        data: {
          resumeVariantId: variant.id,
          bytes: new Uint8Array(input.file.bytes),
          mimeType: input.file.mimeType,
          byteSize: input.file.bytes.byteLength,
          sha256: input.file.sha256,
        },
      })
    }

    await writeSkills(tx as unknown as PrismaClient, variant.id, parsed.skills, 'parsed')
    return variant
  })
}

export interface UpdateResumeInput {
  name?: string
  content?: string
  isDefault?: boolean
  skills?: string[]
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
      await writeSkills(tx as unknown as PrismaClient, variant.id, parsed.skills, 'parsed')
    }

    if (input.skills !== undefined) {
      await writeSkills(tx as unknown as PrismaClient, variant.id, input.skills, 'manual')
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

/**
 * Make one version the active resume. Scoring reads the profile, so callers
 * that want matches refreshed should run `recomputeAll` after this succeeds;
 * the API does exactly that when the active version changes.
 */
export async function activateResumeVersion(
  db: PrismaClient,
  userId: string,
  id: string,
): Promise<ResumeVariant> {
  return db.$transaction(async (tx) => {
    const variant = await tx.resumeVariant.findFirst({ where: { id, userId } })
    if (!variant) throw new HttpError(404, 'No such resume.')
    await tx.resumeVariant.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } })
    return tx.resumeVariant.update({ where: { id: variant.id }, data: { isDefault: true } })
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
      // Prefer the newest remaining version of the same theme, then any resume.
      const sameGroup = variant.groupId
        ? await tx.resumeVariant.findFirst({
            where: { userId, groupId: variant.groupId },
            orderBy: { version: 'desc' },
          })
        : null
      const next =
        sameGroup ??
        (await tx.resumeVariant.findFirst({ where: { userId }, orderBy: { createdAt: 'asc' } }))
      if (next) await tx.resumeVariant.update({ where: { id: next.id }, data: { isDefault: true } })
    }
  })
}

export interface ResumeSkillView {
  name: string
  source: string
}

export async function listResumeSkills(
  db: PrismaClient,
  userId: string,
  variantId: string,
): Promise<ResumeSkillView[]> {
  const variant = await db.resumeVariant.findFirst({ where: { id: variantId, userId }, select: { id: true } })
  if (!variant) throw new HttpError(404, 'No such resume.')
  const rows = await db.resumeSkill.findMany({
    where: { resumeVariantId: variantId },
    orderBy: [{ source: 'asc' }, { name: 'asc' }],
  })
  return rows.map((row) => ({ name: row.name, source: row.source }))
}

export interface ResumeFileInfo {
  mimeType: string
  byteSize: number
  sha256: string
  createdAt: string
}

export async function resumeFileInfo(
  db: PrismaClient,
  userId: string,
  variantId: string,
): Promise<ResumeFileInfo | null> {
  const variant = await db.resumeVariant.findFirst({ where: { id: variantId, userId }, select: { id: true } })
  if (!variant) throw new HttpError(404, 'No such resume.')
  const file = await db.resumeFile.findUnique({ where: { resumeVariantId: variantId } })
  if (!file) return null
  return {
    mimeType: file.mimeType,
    byteSize: file.byteSize,
    sha256: file.sha256,
    createdAt: file.createdAt.toISOString(),
  }
}

/**
 * Build a header-safe Content-Disposition value. The plain `filename` is an
 * ASCII fallback; `filename*` carries the real name so non-ASCII uploads keep
 * their identity. A missing or hostile name becomes `resume`.
 */
export function contentDisposition(filename: string, inline = false): string {
  const cleaned = filename.replace(/[\r\n"]/g, '').trim() || 'resume'
  const ascii = cleaned.replace(/[^\x20-\x7E]/g, '_')
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(cleaned)}`
}

export async function resumeFileBytes(
  db: PrismaClient,
  userId: string,
  variantId: string,
): Promise<{ bytes: Uint8Array; mimeType: string; filename: string } | null> {
  const variant = await db.resumeVariant.findFirst({
    where: { id: variantId, userId },
    select: { id: true, name: true, sourceFilename: true },
  })
  if (!variant) throw new HttpError(404, 'No such resume.')
  const file = await db.resumeFile.findUnique({ where: { resumeVariantId: variantId } })
  if (!file) return null
  return {
    bytes: new Uint8Array(file.bytes),
    mimeType: file.mimeType,
    filename: variant.sourceFilename || `${variant.name.replace(/[^a-zA-Z0-9_-]+/g, '-')}.pdf`,
  }
}

export interface ProfileSyncInput {
  fullName?: string
  email?: string
  phone?: string
  headline?: string
  summary?: string
  city?: string
}

/**
 * Copy a parsed resume into the profile, allowing the user to correct each
 * field first. Empty strings are ignored so a missing fax number never wipes a
 * value the user already typed.
 */
export async function applyResumeToProfile(
  db: PrismaClient,
  userId: string,
  variantId: string,
  corrections: ProfileSyncInput = {},
): Promise<Record<string, string>> {
  const variant = await db.resumeVariant.findFirst({ where: { id: variantId, userId } })
  if (!variant) throw new HttpError(404, 'No such resume.')

  const parsed = summarizeVariant(variant).parsed
  const chosen = {
    fullName: pick(corrections.fullName, parsed.name),
    email: pick(corrections.email, parsed.email),
    phone: pick(corrections.phone, parsed.phone),
    headline: pick(corrections.headline, parsed.headline),
    summary: pick(corrections.summary, parsed.summary),
    city: pick(corrections.city, ''),
  }

  const data = Object.fromEntries(Object.entries(chosen).filter(([, value]) => value !== '')) as ProfileSyncInput
  if (Object.keys(data).length === 0) {
    throw new HttpError(400, 'Nothing on this resume could be copied to the profile.')
  }
  await db.profile.upsert({
    where: { userId },
    create: { userId, ...data },
    update: data,
  })
  return data as Record<string, string>
}

function pick(corrected: string | undefined, fallback: string): string {
  if (corrected !== undefined) return corrected.trim()
  return (fallback ?? '').trim()
}

export interface ResumeSummary {
  id: string
  name: string
  isDefault: boolean
  groupId: string | null
  version: number
  sourceFilename: string | null
  createdAt: string
  updatedAt: string
  contentMd: string
  parsed: ReturnType<typeof parseResumeText>
}

function asArray<T>(value: unknown, fallback: T[]): T[] {
  return Array.isArray(value) ? (value as T[]) : fallback
}

/**
 * Older rows predate some fields in `parsedJson` (skills and warnings were
 * added later). Merge the stored object over a fresh parse so the UI never
 * receives `undefined` where it expects an array.
 */
export function normalizeParsed(
  contentMd: string,
  parsedJson: string,
): ReturnType<typeof parseResumeText> {
  const fallback = parseResumeText(contentMd)
  let stored: Partial<ReturnType<typeof parseResumeText>>
  try {
    stored = JSON.parse(parsedJson) as Partial<ReturnType<typeof parseResumeText>>
  } catch {
    return fallback
  }

  return {
    name: typeof stored.name === 'string' ? stored.name : fallback.name,
    email: typeof stored.email === 'string' ? stored.email : fallback.email,
    phone: typeof stored.phone === 'string' ? stored.phone : fallback.phone,
    links: asArray(stored.links, fallback.links),
    headline: typeof stored.headline === 'string' ? stored.headline : fallback.headline,
    summary: typeof stored.summary === 'string' ? stored.summary : fallback.summary,
    skills: asArray(stored.skills, fallback.skills),
    sections: asArray(stored.sections, fallback.sections),
    yearsExperience:
      typeof stored.yearsExperience === 'number' || stored.yearsExperience === null
        ? stored.yearsExperience
        : fallback.yearsExperience,
    wordCount: typeof stored.wordCount === 'number' ? stored.wordCount : fallback.wordCount,
    warnings: asArray(stored.warnings, fallback.warnings),
  }
}

export function summarizeVariant(variant: ResumeVariant): ResumeSummary {
  const parsed = normalizeParsed(variant.contentMd, variant.parsedJson)

  return {
    id: variant.id,
    name: variant.name,
    isDefault: variant.isDefault,
    groupId: variant.groupId,
    version: variant.version,
    sourceFilename: variant.sourceFilename,
    createdAt: variant.createdAt.toISOString(),
    updatedAt: variant.updatedAt.toISOString(),
    contentMd: variant.contentMd,
    parsed,
  }
}

export interface ResumeGroup {
  groupId: string
  name: string
  activeId: string
  activeVersion: number
  versions: ResumeSummary[]
}

/** One entry per theme, newest version first inside each theme. */
export function groupResumes(variants: ResumeVariant[]): ResumeGroup[] {
  const groups = new Map<string, ResumeVariant[]>()
  for (const variant of variants) {
    const key = variant.groupId ?? variant.id
    const list = groups.get(key) ?? []
    list.push(variant)
    groups.set(key, list)
  }

  const output: ResumeGroup[] = []
  for (const [groupId, list] of groups) {
    const sorted = [...list].sort((a, b) => b.version - a.version)
    const active = sorted.find((item) => item.isDefault) ?? sorted[0]!
    output.push({
      groupId,
      name: active.name,
      activeId: active.id,
      activeVersion: active.version,
      versions: sorted.map(summarizeVariant),
    })
  }
  return output.sort((a, b) => (a.name > b.name ? 1 : -1))
}
