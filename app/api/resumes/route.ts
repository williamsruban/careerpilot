import { createHash } from 'node:crypto'
import { z } from 'zod'
import { entitlementsForUser } from '@/lib/billing/usage'
import { getPrisma } from '@/lib/db'
import { handle, isAllowedOrigin, json, readJson } from '@/lib/http'
import { rateLimitDb } from '@/lib/rate-limit-store'
import { extractResumeText, normalizeResumeMimeType } from '@/lib/resume/extract'
import {
  assertResumeSlot,
  createResumeVariant,
  groupResumes,
  summarizeVariant,
} from '@/lib/resume/service'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

const textSchema = z.object({
  name: z.string().trim().min(2).max(120),
  content: z.string().min(40),
  isDefault: z.boolean().optional().default(false),
  groupId: z.string().trim().min(1).max(60).optional(),
})

function summaryFor(summary: ReturnType<typeof summarizeVariant>) {
  const { contentMd, ...rest } = summary
  return { ...rest, preview: contentMd.slice(0, 400) }
}

export async function GET() {
  return handle(async () => {
    const user = await requireUser()
    const db = await getPrisma()
    const [{ plan, entitlements }, variants] = await Promise.all([
      entitlementsForUser(db, user.id),
      db.resumeVariant.findMany({ where: { userId: user.id }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] }),
    ])

    const groups = groupResumes(variants)
    return json({
      plan,
      limit: entitlements.resumeProfiles,
      // The plan limit counts profiles (themes), not the versions you keep.
      used: groups.length,
      groups,
      variants: variants.map((variant) => summaryFor(summarizeVariant(variant))),
    })
  })
}

/**
 * Accepts either JSON `{ name, content }` (paste) or multipart form data with a
 * file. Both paths end in the same parser and the same plan check.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser()
    if (!isAllowedOrigin(request)) return json({ error: 'Bad origin.' }, { status: 403 })

    const db = await getPrisma()
    const { plan, entitlements } = await entitlementsForUser(db, user.id)
    const contentType = request.headers.get('content-type') ?? ''

    // Bounds the cost of parsing a large file even when the plan is exhausted.
    const rate = await rateLimitDb(db, `resume-upload:${user.id}`, 20, 60 * 60 * 1000)
    if (!rate.ok) {
      return json(
        { error: 'Too many resume uploads. Try again later.' },
        { status: 429, headers: { 'retry-after': String(Math.ceil(rate.retryAfterMs / 1000)) } },
      )
    }

    let name: string
    let content: string
    let sourceFilename: string | null = null
    let isDefault = false
    let groupId: string | null = null
    let filePayload: { bytes: Uint8Array; mimeType: string; sha256: string } | null = null

    if (contentType.includes('multipart/form-data')) {
      let form: FormData
      try {
        form = await request.formData()
      } catch {
        return json({ error: 'Could not read the upload.' }, { status: 400 })
      }

      const file = form.get('file')
      const rawName = form.get('name')
      const rawGroup = form.get('groupId')
      name = typeof rawName === 'string' ? rawName : ''
      groupId = typeof rawGroup === 'string' && rawGroup.trim() ? rawGroup.trim() : null
      isDefault = form.get('isDefault') === 'true' || form.get('isDefault') === 'on'

      if (!file || typeof file === 'string' || !('arrayBuffer' in file)) {
        return json({ error: 'Choose a resume file first.' }, { status: 400 })
      }

      if (!name.trim()) name = file.name.replace(/\.[^.]+$/, '') || 'Resume'
      sourceFilename = file.name
      const bytes = new Uint8Array(await file.arrayBuffer())
      content = await extractResumeText({ name: file.name, type: file.type, bytes })
      filePayload = {
        bytes,
        mimeType: normalizeResumeMimeType(file.name, file.type),
        sha256: createHash('sha256').update(bytes).digest('hex'),
      }
    } else {
      const parsed = textSchema.safeParse(await readJson(request))
      if (!parsed.success) {
        return json(
          { error: parsed.error.issues[0]?.message ?? 'Give the resume a name and paste its text.' },
          { status: 400 },
        )
      }
      name = parsed.data.name
      content = parsed.data.content
      isDefault = parsed.data.isDefault
      groupId = parsed.data.groupId ?? null
    }

    if (!content.trim()) {
      return json({ error: 'No text could be read from that resume.' }, { status: 400 })
    }

    // Adding a version to an existing theme is allowed even at the plan limit.
    await assertResumeSlot(db, user.id, plan, entitlements, groupId)

    const variant = await createResumeVariant(db, user.id, plan, entitlements, {
      name,
      content,
      sourceFilename,
      isDefault,
      groupId,
      file: filePayload,
    })

    return json({ ok: true, resume: summaryFor(summarizeVariant(variant)) }, { status: 201 })
  })
}
