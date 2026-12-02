import type { RoleFamily } from '@/lib/normalize'

/**
 * Deterministic interview preparation.
 *
 * The bank is fixed, chosen by role family, and salted with the job's own
 * vocabulary. Hints describe how to structure an answer; they never invent an
 * achievement for the candidate.
 */

export type QuestionCategory = 'behavioral' | 'technical' | 'role' | 'logistics'

export interface InterviewQuestion {
  id: string
  category: QuestionCategory
  question: string
  hint: string
}

export interface InterviewPackInput {
  roleFamily: RoleFamily
  jobTitle?: string
  company?: string
  description?: string
  matchedKeywords?: string[]
  answers?: Record<string, string>
  city?: string
}

const BEHAVIORAL: InterviewQuestion[] = [
  {
    id: 'behavioral:intro',
    category: 'behavioral',
    question: 'Tell me about yourself and why this role is the next step.',
    hint: 'Ninety seconds: current work, one proof point, then why this team. Do not retell the whole resume.',
  },
  {
    id: 'behavioral:ownership',
    category: 'behavioral',
    question: 'Describe a project you owned end to end. What did you decide, and what changed because of it?',
    hint: 'Name the constraint, the trade-off you chose, and the result you could measure.',
  },
  {
    id: 'behavioral:conflict',
    category: 'behavioral',
    question: 'Tell me about a disagreement with a teammate. How did it end?',
    hint: 'Focus on how you found the missing fact, not on who was right.',
  },
  {
    id: 'behavioral:deadline',
    category: 'behavioral',
    question: 'Describe a deadline you missed or nearly missed. What did you change afterwards?',
    hint: 'Say what you saw late, what you cut, and the process change that stuck.',
  },
  {
    id: 'behavioral:debug',
    category: 'behavioral',
    question: 'Walk me through a production issue you debugged. How did you find the cause?',
    hint: 'Show the narrowing: symptom, hypothesis, evidence, fix, guard against a repeat.',
  },
  {
    id: 'behavioral:feedback',
    category: 'behavioral',
    question: 'What is the most useful feedback you have received, and what did you do with it?',
    hint: 'Pick real feedback. Show the change in behaviour, not just the intention.',
  },
]

const TECHNICAL: Record<RoleFamily, InterviewQuestion[]> = {
  FULLSTACK: [
    {
      id: 'technical:async',
      category: 'technical',
      question: 'Explain closures and the event loop, and where async code in a request can surprise you.',
      hint: 'Use one concrete bug you have seen: a stale closure, an unawaited promise, or shared mutable state.',
    },
    {
      id: 'technical:react',
      category: 'technical',
      question: 'How does React decide what to re-render, and when do keys or memoisation matter?',
      hint: 'Talk about state ownership and identity first; optimisations second.',
    },
    {
      id: 'technical:api',
      category: 'technical',
      question: 'Design an API endpoint for a write that must not run twice. What makes it safe?',
      hint: 'Cover validation, auth, idempotency keys, transactions, and the response on a retry.',
    },
    {
      id: 'technical:sql',
      category: 'technical',
      question: 'A page got slow after adding a relation. How would you find and fix the query problem?',
      hint: 'Mention the query plan, indexes, N+1 access, and what you measured before and after.',
    },
    {
      id: 'technical:auth',
      category: 'technical',
      question: 'How would you keep a web session secure across a browser and a server?',
      hint: 'Cookies versus tokens, expiry, rotation, CSRF, and what you store server-side.',
    },
    {
      id: 'technical:testing',
      category: 'technical',
      question: 'What do you test at unit, integration and end-to-end level, and why there?',
      hint: 'Use a failure that a unit test would miss but an integration test catches.',
    },
  ],
  JAVA: [
    {
      id: 'technical:jvm',
      category: 'technical',
      question: 'Walk through JVM memory, garbage collection, and a symptom that made you tune it.',
      hint: 'Heap versus stack, generations, and the metric that told you something was wrong.',
    },
    {
      id: 'technical:spring',
      category: 'technical',
      question: 'How does Spring wire beans, and when does dependency injection become hard to reason about?',
      hint: 'Scopes, proxies, and one circular or conditional wiring problem you resolved.',
    },
    {
      id: 'technical:transactions',
      category: 'technical',
      question: 'Explain transaction boundaries and isolation in a Spring service. Where do they leak?',
      hint: 'Self-invocation, checked exceptions, rollback rules, and a real boundary you moved.',
    },
    {
      id: 'technical:concurrency',
      category: 'technical',
      question: 'How do you size a thread pool, and what happens when the queue fills?',
      hint: 'CPU versus IO work, backpressure, timeouts, and the failure mode you observed.',
    },
    {
      id: 'technical:jpa',
      category: 'technical',
      question: 'How do you spot and fix an N+1 query in JPA?',
      hint: 'Fetch strategy, joins, projections, and the query log that proved it.',
    },
    {
      id: 'technical:testing',
      category: 'technical',
      question: 'How do you test a Spring service that talks to a database and an external API?',
      hint: 'Slices, mocks versus containers, and what you deliberately do not mock.',
    },
  ],
  LARAVEL: [
    {
      id: 'technical:lifecycle',
      category: 'technical',
      question: 'Walk through a Laravel request from the front controller to the response.',
      hint: 'Kernel, middleware, routing, container resolution, and one place you added behaviour.',
    },
    {
      id: 'technical:eloquent',
      category: 'technical',
      question: 'Explain Eloquent relationships and a query problem you fixed with eager loading.',
      hint: 'Lazy versus eager, N+1, and what the query count was before and after.',
    },
    {
      id: 'technical:queues',
      category: 'technical',
      question: 'Design a queued job that is safe to retry and does not send duplicate email.',
      hint: 'Idempotency, unique jobs, backoff, failed-job handling, and an observable signal.',
    },
    {
      id: 'technical:middleware',
      category: 'technical',
      question: 'How do middleware and policies split authentication from authorisation?',
      hint: 'Use an example where a route was reachable by the wrong user and how you closed it.',
    },
    {
      id: 'technical:validation',
      category: 'technical',
      question: 'Where does validation belong in a Laravel application, and what does it not protect?',
      hint: 'Form requests, domain rules, and the database constraint you still keep.',
    },
    {
      id: 'technical:testing',
      category: 'technical',
      question: 'How do you test a Laravel feature that touches the database, queue and mailer?',
      hint: 'Factories, database transactions, fakes, and the assertion that matters.',
    },
  ],
}

function roleQuestions(input: InterviewPackInput): InterviewQuestion[] {
  const title = input.jobTitle?.trim() || 'this role'
  const company = input.company?.trim() || 'this company'
  const questions: InterviewQuestion[] = [
    {
      id: 'role:closest-project',
      category: 'role',
      question: `Walk me through the project on your resume closest to ${title}.`,
      hint: 'Choose the project with the clearest overlap in stack and scale. Explain your part, not the team’s.',
    },
    {
      id: 'role:why-company',
      category: 'role',
      question: `Why ${company}?`,
      hint: 'Use one specific thing from the posting or product. Generic praise is the most common miss.',
    },
    {
      id: 'role:first-30',
      category: 'role',
      question: `What would you do in your first 30 days as ${title}?`,
      hint: 'Listen, map the system, ship one small thing, then name the risk you would watch.',
    },
  ]

  const keywords = (input.matchedKeywords ?? [])
    .map((keyword) => keyword.trim())
    .filter((keyword) => keyword.length > 1)
    .slice(0, 2)

  for (const keyword of keywords) {
    questions.push({
      id: `role:keyword-${keyword.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      category: 'role',
      question: `Describe a production problem you solved with ${keyword}.`,
      hint: 'Name the constraint, what you tried first, and the evidence that the fix worked.',
    })
  }

  return questions
}

function logisticsQuestions(input: InterviewPackInput): InterviewQuestion[] {
  const answers = input.answers ?? {}
  const questions: InterviewQuestion[] = []

  if (answers.noticePeriod?.trim()) {
    questions.push({
      id: 'logistics:notice',
      category: 'logistics',
      question: 'What is your notice period, and when could you start?',
      hint: `Your vault says: ${answers.noticePeriod.trim()}. Keep the spoken answer identical.`,
    })
  }
  if (answers.startAvailability?.trim()) {
    questions.push({
      id: 'logistics:availability',
      category: 'logistics',
      question: 'What does your availability look like for interviews and a start date?',
      hint: `Your vault says: ${answers.startAvailability.trim()}. Offer two concrete slots if asked.`,
    })
  }
  if (answers.workAuthorization?.trim()) {
    questions.push({
      id: 'logistics:authorization',
      category: 'logistics',
      question: 'Are you authorised to work where this role is based?',
      hint: `Your vault says: ${answers.workAuthorization.trim()}. State it once, without over-explaining.`,
    })
  }
  if (answers.relocate?.trim()) {
    questions.push({
      id: 'logistics:relocate',
      category: 'logistics',
      question: 'Would you relocate for this role?',
      hint: `Your vault says: ${answers.relocate.trim()}. Be specific about timing if you say yes.`,
    })
  }

  return questions
}

export function buildInterviewPack(input: InterviewPackInput): {
  questions: InterviewQuestion[]
  focusKeywords: string[]
} {
  const technical = TECHNICAL[input.roleFamily] ?? TECHNICAL.FULLSTACK
  const focusKeywords = (input.matchedKeywords ?? []).slice(0, 6)

  return {
    questions: [
      ...BEHAVIORAL,
      ...technical,
      ...roleQuestions(input),
      ...logisticsQuestions(input),
    ],
    focusKeywords,
  }
}
