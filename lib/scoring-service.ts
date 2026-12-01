import type { PrismaClient } from '@/generated/client'
import { decodeVector, embed, embeddingStatus, encodeVector } from './embeddings'
import { blendWithSimilarity, scoreJob } from './match'
import type { RoleFamily } from './normalize'

type Db = PrismaClient

/** Loads or computes the posting's vector. Null means "use deterministic". */
async function jobVector(db: Db, job: {
  id: string
  title: string
  descriptionMd: string
  embedding: Uint8Array | null
  embeddingModel: string | null
}): Promise<Float32Array | null> {
  const stored = decodeVector(job.embedding)
  if (stored) return stored
  if (embeddingStatus().state === 'unavailable') return null

  const vector = await embed(`${job.title}. ${job.descriptionMd}`.slice(0, 4000))
  if (!vector) return null

  await db.jobPosting.update({
    where: { id: job.id },
    data: { embedding: encodeVector(vector), embeddingModel: 'Xenova/all-MiniLM-L6-v2' },
  })
  return vector
}

export interface ScoreSummary {
  jobId: string
  scores: { searchProfileId: string; score: number; scorer: 'DETERMINISTIC' | 'HYBRID' }[]
  embeddings: string
  similarity: number | null
}

export async function recomputeScores(db: Db, jobId: string, userId: string): Promise<ScoreSummary | null> {
  const [job, profiles, profile] = await Promise.all([
    db.jobPosting.findFirst({ where: { id: jobId, userId } }),
    db.searchProfile.findMany({ where: { userId, active: true } }),
    db.profile.findUnique({ where: { userId } }),
  ])

  if (!job) return null

  let similarity: number | null = null
  let vector: Float32Array | null = null
  const status = embeddingStatus()

  if (status.state !== 'unavailable') {
    try {
      const profileVector = await embed(
        `${profile?.headline ?? ''}. ${profile?.summary ?? ''}`.slice(0, 4000),
      )
      vector = await jobVector(db, job)
      if (profileVector && vector) {
        const { cosine } = await import('./embeddings')
        similarity = Math.max(0, Math.min(1, (cosine(profileVector, vector) + 1) / 2))
      }
    } catch (error) {
      console.warn('[careerpilot] embedding scoring failed, staying deterministic:', (error as Error).message)
      similarity = null
    }
  }

  const written: ScoreSummary['scores'] = []

  for (const search of profiles) {
    const base = scoreJob(
      {
        title: job.title,
        description: job.descriptionMd,
        location: job.location,
        workMode: job.workMode,
        roleFamily: job.roleFamily as RoleFamily | null,
        postedAt: job.postedAt,
      },
      {
        roleFamily: search.roleFamily as RoleFamily,
        keywords: JSON.parse(search.keywordsJson || '[]') as string[],
        locations: JSON.parse(search.locationsJson || '[]') as string[],
      },
    )

    const result = similarity === null ? base : blendWithSimilarity(base, similarity)

    await db.matchScore.upsert({
      where: { jobId_searchProfileId: { jobId: job.id, searchProfileId: search.id } },
      create: {
        userId,
        jobId: job.id,
        searchProfileId: search.id,
        score: result.score,
        scorer: result.scorer,
        reasonsJson: JSON.stringify(result.reasons),
      },
      update: {
        score: result.score,
        scorer: result.scorer,
        reasonsJson: JSON.stringify(result.reasons),
        computedAt: new Date(),
      },
    })

    written.push({ searchProfileId: search.id, score: result.score, scorer: result.scorer })
  }

  return {
    jobId: job.id,
    scores: written,
    embeddings: embeddingStatus().state,
    similarity,
  }
}

export async function recomputeAll(db: Db, userId: string): Promise<number> {
  const jobs = await db.jobPosting.findMany({ where: { userId }, select: { id: true } })
  for (const job of jobs) await recomputeScores(db, job.id, userId)
  return jobs.length
}
