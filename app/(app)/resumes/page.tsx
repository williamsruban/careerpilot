import Link from 'next/link'
import { ResumeManager, type ResumeGroupItem } from '@/components/ResumeManager'
import { Empty, PageHead } from '@/components/ui'
import { entitlementsForUser, getUsage } from '@/lib/billing/usage'
import { getPrisma } from '@/lib/db'
import { requirePageUser } from '@/lib/tenancy'
import { groupResumes } from '@/lib/resume/service'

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

  const files = await db.resumeFile.findMany({
    where: { resumeVariantId: { in: variants.map((variant) => variant.id) } },
    select: { resumeVariantId: true, mimeType: true, byteSize: true },
  })
  const fileInfo = new Map(files.map((file) => [file.resumeVariantId, file]))

  const groups: ResumeGroupItem[] = groupResumes(variants).map((group) => ({
    groupId: group.groupId,
    name: group.name,
    activeId: group.activeId,
    activeVersion: group.activeVersion,
    versions: group.versions.map((version) => ({
      id: version.id,
      name: version.name,
      version: version.version,
      isDefault: version.isDefault,
      groupId: version.groupId,
      sourceFilename: version.sourceFilename,
      createdAt: version.createdAt,
      hasFile: fileInfo.has(version.id),
      mimeType: fileInfo.get(version.id)?.mimeType ?? null,
      byteSize: fileInfo.get(version.id)?.byteSize ?? null,
      preview: version.contentMd.slice(0, 400),
      parsed: {
        name: version.parsed.name,
        email: version.parsed.email,
        phone: version.parsed.phone,
        headline: version.parsed.headline,
        summary: version.parsed.summary,
        skills: version.parsed.skills,
        yearsExperience: version.parsed.yearsExperience,
        wordCount: version.parsed.wordCount,
        warnings: version.parsed.warnings,
      },
    })),
  }))

  return (
    <>
      <PageHead
        kicker={`${groups.length} of ${entitlements.resumeProfiles} resume profiles · ${tailoringUsage.used}/${tailoringUsage.limit} tailorings used this month`}
        title="My resume"
        sub="Keep every version of each resume profile, choose the active one, and copy verified details into your profile. Every result is template-assembled from your own text."
      />

      <ResumeManager groups={groups} limit={entitlements.resumeProfiles} used={groups.length} plan={plan} />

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
