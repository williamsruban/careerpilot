import { getPrisma } from '@/lib/db'
import { handle, json, requireSession } from '@/lib/http'

export const dynamic = 'force-dynamic'

/** Everything, in one file. Local-first means you can always walk away with it. */
export async function GET() {
  return handle(async () => {
    await requireSession()
    const db = await getPrisma()

    const [profile, searchProfiles, resumeVariants, jobs, scores, applications, autofillRules, events, settings] =
      await Promise.all([
        db.profile.findMany(),
        db.searchProfile.findMany(),
        db.resumeVariant.findMany(),
        db.jobPosting.findMany(),
        db.matchScore.findMany(),
        db.application.findMany(),
        db.autofillRule.findMany(),
        db.eventLog.findMany(),
        db.setting.findMany(),
      ])

    const payload = {
      exportedAt: new Date().toISOString(),
      version: 1,
      profile,
      searchProfiles,
      resumeVariants,
      jobs: jobs.map((job) => ({
        ...job,
        // Bytes are not JSON-friendly; vectors are recomputable.
        embedding: job.embedding ? `[${job.embedding.byteLength} bytes]` : null,
      })),
      scores,
      applications,
      autofillRules,
      events,
      settings,
    }

    return new Response(JSON.stringify(payload, null, 2), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="careerpilot-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    })
  })
}
