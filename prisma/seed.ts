import 'dotenv/config'
import { PrismaClient } from '../generated/client'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { canonicalUrl, dedupeKeyFor, sourceFromUrl } from '../lib/capture'
import { detectRoleFamily, normalizeLocation } from '../lib/normalize'
import { scoreJob } from '../lib/match'
import { nextActionFor } from '../lib/reminders'

const databaseUrl = process.env.DATABASE_URL ?? 'file:./prisma/dev.db'
const driver = process.env.DB_DRIVER ?? 'sqlite'

// Same switch as lib/db.ts, repeated here because this script is outside the
// Next module graph and cannot use the `@/` alias under tsx.
const adapter =
  driver === 'libsql'
    ? new (await import('@prisma/adapter-libsql')).PrismaLibSql({
        url: databaseUrl,
        authToken: process.env.TURSO_AUTH_TOKEN,
      })
    : new PrismaBetterSqlite3({ url: databaseUrl })

const prisma = new PrismaClient({ adapter } as never)

const SEARCHES = [
  {
    name: 'Full stack — React + Node',
    roleFamily: 'FULLSTACK' as const,
    keywords: ['full stack', 'react', 'react.js', 'node', 'node.js', 'typescript', 'javascript', 'rest api', 'mysql', 'mongodb', 'postgresql'],
    locations: ['Chennai', 'Bangalore', 'Remote'],
  },
  {
    name: 'Java — Spring Boot',
    roleFamily: 'JAVA' as const,
    keywords: ['java', 'spring boot', 'spring', 'hibernate', 'microservices', 'rest api', 'jwt', 'mysql', 'mongodb', 'postgresql'],
    locations: ['Chennai', 'Bangalore', 'Remote'],
  },
  {
    name: 'Laravel — PHP',
    roleFamily: 'LARAVEL' as const,
    keywords: ['laravel', 'php', 'codeigniter', 'eloquent', 'mysql', 'rest api', 'jwt'],
    locations: ['Chennai', 'Bangalore', 'Remote'],
  },
]

const JOBS = [
  {
    title: 'Senior Full Stack Engineer',
    company: 'Kavery Logistics',
    location: 'Chennai, Tamil Nadu, India',
    url: 'https://example.com/jobs/kavery-senior-fullstack',
    posted: 2,
    description:
      'We run the dispatch platform for a fleet of 2,400 trucks. Stack: React, Next.js, Node, TypeScript, PostgreSQL, Redis. You will own the ops dashboard end to end and pair with the dispatch team in Chennai. Hybrid, three days in the Guindy office.',
  },
  {
    title: 'Full Stack Developer (React / Node)',
    company: 'Northline Health',
    location: 'Bengaluru, Karnataka, India',
    url: 'https://example.com/jobs/northline-fullstack',
    posted: 5,
    description:
      'Patient scheduling for 90 clinics. React, TypeScript, Node, GraphQL, PostgreSQL. Small team, you ship weekly. Hybrid in Indiranagar.',
  },
  {
    title: 'Staff Engineer, Platform',
    company: 'Meridian Labs',
    location: 'Remote (India)',
    url: 'https://example.com/jobs/meridian-staff-platform',
    posted: 1,
    description:
      'Fully remote platform team. TypeScript, Node, Next.js, AWS, Terraform, PostgreSQL. You will lead the API layer and mentor two engineers.',
  },
  {
    title: 'Java Backend Engineer',
    company: 'Vaigai Payments',
    location: 'Chennai, India',
    url: 'https://example.com/jobs/vaigai-java-backend',
    posted: 3,
    description:
      'Payments switching at scale. Java 21, Spring Boot, Kafka, PostgreSQL, Docker, Kubernetes. On-site in Taramani. Experience with idempotency and ledgers valued.',
  },
  {
    title: 'Senior Java Developer',
    company: 'Orbit Financial',
    location: 'Bangalore, India',
    url: 'https://example.com/jobs/orbit-senior-java',
    posted: 9,
    description:
      'Core banking services. Java, Spring Boot, Hibernate, microservices, Oracle. Hybrid, Whitefield. You will modernise a monolith into services.',
  },
  {
    title: 'Backend Engineer — Java / Spring',
    company: 'Tessera Cloud',
    location: 'Remote',
    url: 'https://example.com/jobs/tessera-java-spring',
    posted: 12,
    description:
      'Remote-first infra company. Java, Spring Boot, Kafka, Docker, AWS. Async team across IST and CET.',
  },
  {
    title: 'Laravel Developer',
    company: 'Palmleaf Studio',
    location: 'Chennai, India',
    url: 'https://example.com/jobs/palmleaf-laravel',
    posted: 4,
    description:
      'Agency building commerce sites. Laravel, PHP 8.3, Eloquent, MySQL, Redis, Livewire, Vue. On-site in Adyar, four-day client week.',
  },
  {
    title: 'Senior PHP / Laravel Engineer',
    company: 'Banyan Retail',
    location: 'Bengaluru, India',
    url: 'https://example.com/jobs/banyan-laravel',
    posted: 7,
    description:
      'Retail inventory for 300 stores. Laravel, PHP, MySQL, Redis, queues, Laravel Horizon. Hybrid, Koramangala.',
  },
  {
    title: 'Full Stack Developer — Laravel + Vue',
    company: 'Coralstack',
    location: 'Remote',
    url: 'https://example.com/jobs/coralstack-laravel-vue',
    posted: 15,
    description:
      'Remote product team. Laravel, Vue, MySQL, Tailwind. You will own billing and onboarding flows.',
  },
  {
    title: 'Principal Full Stack Engineer',
    company: 'Aether Grid',
    location: 'Chennai, India',
    url: 'https://example.com/jobs/aether-principal-fullstack',
    posted: 22,
    description:
      'Energy dashboards. React, Node, TypeScript, PostgreSQL, GraphQL, AWS. Hybrid. Heavy on architecture reviews.',
  },
  {
    title: 'Java Engineer — Market Data',
    company: 'Kestrel Trading',
    location: 'Bangalore, India',
    url: 'https://example.com/jobs/kestrel-java-market-data',
    posted: 31,
    description:
      'Low-latency market data. Java, Spring, JVM tuning, Kafka, Gradle. On-site, MG Road. Prior fintech preferred.',
  },
  {
    title: 'Laravel Engineer (Contract)',
    company: 'Sundial EdTech',
    location: 'Remote (India)',
    url: 'https://example.com/jobs/sundial-laravel-contract',
    posted: 6,
    description:
      'Six-month contract. Laravel, PHP, MySQL, Stripe, queued jobs. Remote, IST overlap required.',
  },
]

const PROFILE = {
  fullName: 'Ruban Williams',
  email: 'rubanwilliams09@gmail.com',
  phone: '+91 6374868767',
  city: 'Panruti, Tamil Nadu',
  headline: 'Full-stack developer — Java (Spring Boot), Laravel, React.js',
  summary:
    'Full-stack developer with four years of experience in Java (Spring Boot), PHP (Laravel), and React.js. At VNET Cloud I lead three enterprise applications — Blue Taxi, Prati, and internal tools — building REST APIs, role-based access, and React dashboards for 500+ daily users. Before that, at Hema\u2019s Enterprises, I built Spring Boot and React applications, integrated SAP APIs for bi-directional ERP sync, and delivered four Laravel and MySQL systems for compliance, tasks, transport, and meetings. Comfortable with MySQL, MongoDB, and PostgreSQL, JWT authentication, and Agile delivery. M.Sc. Computer Science, St. Joseph\u2019s College of Arts and Science.',
  linksJson: JSON.stringify({
    linkedin: 'https://www.linkedin.com/in/rubanwilliams/',
    github: 'https://github.com/williamsruban',
    portfolio: '',
  }),
  answersJson: JSON.stringify({
    firstName: 'Ruban',
    lastName: 'Williams',
    preferredName: '',
    email: 'rubanwilliams09@gmail.com',
    phone: '+91 6374868767',
    city: 'Panruti, Tamil Nadu',
    linkedin: 'https://www.linkedin.com/in/rubanwilliams/',
    github: 'https://github.com/williamsruban',
    portfolio: '',
    noticePeriod: '',
    currentCtc: '',
    expectedCtc: '',
    workAuthorization: 'Indian citizen, no sponsorship needed',
    relocate: 'Open to Chennai, Bengaluru, and remote roles',
    startAvailability: '',
    whyCompany: '',
  }),
}

async function main() {
  await prisma.profile.upsert({
    where: { id: 'owner' },
    create: { id: 'owner', ...PROFILE },
    update: PROFILE,
  })

  for (const search of SEARCHES) {
    const existing = await prisma.searchProfile.findFirst({ where: { name: search.name } })
    const data = {
      name: search.name,
      roleFamily: search.roleFamily,
      keywordsJson: JSON.stringify(search.keywords),
      locationsJson: JSON.stringify(search.locations),
      minScore: 45,
      active: true,
    }
    if (existing) await prisma.searchProfile.update({ where: { id: existing.id }, data })
    else await prisma.searchProfile.create({ data })
  }

  const searches = await prisma.searchProfile.findMany()

  const variants = [
    { name: 'Full stack — React, Node', tags: ['react', 'node', 'typescript'], isDefault: true },
    { name: 'Java — Spring Boot', tags: ['java', 'spring'], isDefault: false },
    { name: 'Laravel — PHP', tags: ['laravel', 'php'], isDefault: false },
  ]
  for (const variant of variants) {
    const existing = await prisma.resumeVariant.findFirst({ where: { name: variant.name } })
    if (!existing) {
      await prisma.resumeVariant.create({
        data: {
          name: variant.name,
          tagsJson: JSON.stringify(variant.tags),
          isDefault: variant.isDefault,
          contentMd: `# ${variant.name}\n\nReplace this with your real CV. The matcher reads your profile summary, not this file, so this can stay short.\n`,
        },
      })
    }
  }

  for (const job of JOBS) {
    const url = canonicalUrl(job.url)
    const roleFamily = detectRoleFamily(job.title, job.description)
    const location = normalizeLocation(job.location)

    const created = await prisma.jobPosting.upsert({
      where: { dedupeKey: dedupeKeyFor({ url: job.url, title: job.title, company: job.company }) },
      create: {
        source: sourceFromUrl(job.url),
        externalUrl: url,
        dedupeKey: dedupeKeyFor({ url: job.url, title: job.title, company: job.company }),
        title: job.title,
        company: job.company,
        location: job.location,
        workMode: location.workMode,
        roleFamily,
        descriptionMd: job.description,
        postedAt: new Date(Date.now() - job.posted * 86_400_000),
      },
      update: {
        title: job.title,
        company: job.company,
        location: job.location,
        descriptionMd: job.description,
      },
    })

    for (const search of searches) {
      const result = scoreJob(
        {
          title: created.title,
          description: created.descriptionMd,
          location: created.location,
          workMode: created.workMode,
          roleFamily: created.roleFamily,
          postedAt: created.postedAt,
        },
        {
          roleFamily: search.roleFamily,
          keywords: JSON.parse(search.keywordsJson) as string[],
          locations: JSON.parse(search.locationsJson) as string[],
        },
      )

      await prisma.matchScore.upsert({
        where: { jobId_searchProfileId: { jobId: created.id, searchProfileId: search.id } },
        create: {
          jobId: created.id,
          searchProfileId: search.id,
          score: result.score,
          scorer: result.scorer,
          reasonsJson: JSON.stringify(result.reasons),
        },
        update: { score: result.score, scorer: result.scorer, reasonsJson: JSON.stringify(result.reasons) },
      })
    }
  }

  // A small amount of history so the pipeline and insights are not empty.
  const tracked = await prisma.jobPosting.findMany({ take: 6, orderBy: { postedAt: 'desc' } })
  const stages = ['APPLIED', 'SCREENING', 'READY', 'PREPARING', 'APPLIED', 'INTERVIEW'] as const

  for (const [index, job] of tracked.entries()) {
    const status = stages[index % stages.length]
    await prisma.application.upsert({
      where: { jobId: job.id },
      create: {
        jobId: job.id,
        status,
        appliedAt: status === 'APPLIED' || status === 'SCREENING' || status === 'INTERVIEW' ? new Date(Date.now() - (index + 2) * 86_400_000) : null,
        nextActionAt: nextActionFor(status),
        notes: index === 0 ? 'Referred by Priya. Ask about the on-call rotation.' : null,
      },
      update: {},
    })
  }

  await prisma.autofillRule.upsert({
    where: { host: 'boards.greenhouse.io' },
    create: {
      host: 'boards.greenhouse.io',
      verified: true,
      fieldMapJson: JSON.stringify({
        first_name: 'firstName',
        last_name: 'lastName',
        email: 'email',
        phone: 'phone',
        'job_application[location]': 'city',
        'urls[LinkedIn]': 'linkedin',
        'urls[GitHub]': 'github',
        'urls[Portfolio]': 'portfolio',
      }),
    },
    update: {},
  })

  await prisma.setting.upsert({
    where: { key: 'autofill.dailyCap' },
    create: { key: 'autofill.dailyCap', value: '20' },
    update: {},
  })

  await prisma.eventLog.create({ data: { kind: 'seed.completed', detailJson: '{}' } })

  const counts = {
    jobs: await prisma.jobPosting.count(),
    applications: await prisma.application.count(),
    scores: await prisma.matchScore.count(),
  }
  console.log('Seeded:', counts)
}

main()
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
