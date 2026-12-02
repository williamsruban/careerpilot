import Link from 'next/link'
import { ResumeManager } from '@/components/ResumeManager'
import { Empty, PageHead } from '@/components/ui'
import { entitlementsForUser, getUsage } from '@/lib/billing/usage'
import { getPrisma } from '@/lib/db'
import { requirePageUser } from '@/lib/tenancy'
import { summarizeVariant } from '@/lib/resume/service'

export const dynamic = 'force-dynamic'

export default async function ResumesPage() {
  const user = await requirePageUser()
  const db = await getPrisma()

  const [{ plan, entitlements }, variants, tailoringUsage, interviewUsage, tailorings] = await Promise.all([
    entitlementsForUser(db, user.id),
    db.resumeVariant.findMany({
      where: { userId: user.id },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    }),
    getUsage(db, user.id, 'resume_tailoring'),
    getUsage(db, user.id, 'interview_prep'),
    db.resumeTailoring.findMany({
      where: { userId: user.id },
      include: {
        job: { select: { id: true, title: true, company: true } },
        resumeVariant: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
    }),
  ])

  const resumes = variants.map((variant) => {
    const summary = summarizeVariant(variant)
    return {
      id: summary.id,
      name: summary.name,
      isDefault: summary.isDefault,
      sourceFilename: summary.sourceFilename,
      createdAt: summary.createdAt,
      preview: summary.contentMd.slice(0, 400),
      parsed: {
        name: summary.parsed.name,
        email: summary.parsed.email,
        phone: summary.parsed.phone,
        headline: summary.parsed.headline,
        summary: summary.parsed.summary,
        skills: summary.parsed.skills,
        yearsExperience: summary.parsed.yearsExperience,
        wordCount: summary.parsed.wordCount,
        warnings: summary.parsed.warnings,
      },
    }
  })

  return (
    <>
      <PageHead
        kicker={`${variants.length} of ${entitlements.resumeProfiles} resume profiles · ${tailoringUsage.used}/${tailoringUsage.limit} tailorings used this month`}
        title="Resumes"
        sub="Upload a resume, check what the parser found, then tailor a copy for a specific job. Every result is template-assembled from your own text."
      />

      <ResumeManager variants={resumes} limit={entitlements.resumeProfiles} used={variants.length} plan={plan} />

      <section className="panel">
        <div className="panel-head">
          <h2>Tailoring history</h2>
          <span className="hint">
            {tailoringUsage.used}/{tailoringUsage.limit} this month · {interviewUsage.used}/{interviewUsage.limit}{' '}
            interview packs
          </span>
        </div>

        {tailorings.length === 0 ? (
          <Empty title="No tailored copy yet.">
            Open a job and use <b>Tailor a resume</b>. The result is saved here and can be copied as Markdown.
          </Empty>
        ) : (
          <ul className="list">
            {tailorings.map((tailoring) => {
              const matched = JSON.parse(tailoring.matchedJson || '[]') as string[]
              const gaps = JSON.parse(tailoring.gapsJson || '[]') as string[]
              return (
                <li key={tailoring.id}>
                  <div className="what">
                    <strong>
                      <Link href={`/jobs/${tailoring.job.id}`}>{tailoring.job.title}</Link> · {tailoring.job.company}
                    </strong>
                    <span>
                      {tailoring.resumeVariant.name} · {tailoring.createdAt.toLocaleDateString('en-IN')}
                    </span>
                    <span>
                      {matched.length} matched · {gaps.length} gaps
                    </span>
                    <details className="resume-details">
                      <summary>Open the tailored copy</summary>
                      <pre className="resume-output">{tailoring.contentMd}</pre>
                      {gaps.length ? (
                        <p className="small muted">Consider adding: {gaps.join(' · ')}</p>
                      ) : null}
                    </details>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </>
  )
}
