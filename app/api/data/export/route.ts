import { getPrisma } from '@/lib/db'
import { handle, json } from '@/lib/http'
import { requireUser } from '@/lib/tenancy'

export const dynamic = 'force-dynamic'

/** Everything, in one file. Local-first means you can always walk away with it. */
export async function GET() {
  return handle(async () => {
    const user = await requireUser()
    const db = await getPrisma()
    const where = { userId: user.id }

    const [profile, searchProfiles, resumeVariants, jobs, scores, applications, autofillRules, events, settings] =
      await Promise.all([
        db.profile.findMany({ where }),
        db.searchProfile.findMany({ where }),
        db.resumeVariant.findMany({ where }),
        db.jobPosting.findMany({ where }),
        db.matchScore.findMany({ where }),
        db.application.findMany({ where }),
        db.autofillRule.findMany({ where }),
        db.eventLog.findMany({ where }),
        db.setting.findMany({ where }),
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
