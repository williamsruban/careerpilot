import { describe, expect, it } from 'vitest'
import { buildInterviewPack } from '@/lib/interview/bank'
import {
  DOCX_MIME,
  inlineResumeMimeType,
  normalizeResumeMimeType,
} from '@/lib/resume/extract'
import { parseResumeText } from '@/lib/resume/parse'
import { tailorResume } from '@/lib/resume/tailor'

const RESUME = `Asha Menon
Full Stack Engineer
asha@example.com
+91 98765 43210
https://github.com/asha

Summary
Seven years building payment systems with React and Node.

Skills
React, TypeScript, Node.js, PostgreSQL

Experience
- Built a payments dashboard in React.
- Reduced API latency by 40 percent.

Education
B.E. Computer Science, Anna University`

const profile = {
  fullName: 'Asha Menon',
  headline: 'Full stack engineer',
  city: 'Chennai',
  summary: 'I build small, reviewable systems and test what can break.',
}

const job = {
  title: 'Senior Full Stack Engineer',
  company: 'Kavery Logistics',
  location: 'Chennai',
  description: 'We use React, Node.js, TypeScript and AWS.',
}

describe('parseResumeText', () => {
  it('reads contact details, sections and skills without a model', () => {
    const parsed = parseResumeText(RESUME)

    expect(parsed.name).toBe('Asha Menon')
    expect(parsed.email).toBe('asha@example.com')
    expect(parsed.phone).toContain('98765')
    expect(parsed.links).toContain('https://github.com/asha')
    expect(parsed.summary.toLowerCase()).toContain('seven years')
    expect(parsed.skills).toContain('React')
    expect(parsed.skills).toContain('TypeScript')
    expect(parsed.sections.map((section) => section.key)).toEqual(
      expect.arrayContaining(['summary', 'skills', 'experience', 'education']),
    )
    expect(parsed.wordCount).toBeGreaterThan(20)
  })

  it('reads an inline skills line as its own section', () => {
    const parsed = parseResumeText(`Sam Rao\nsam@example.com\n\nSkills: Java, Spring, JPA`)
    expect(parsed.skills).toEqual(expect.arrayContaining(['Java', 'Spring', 'JPA']))
    expect(parsed.sections.some((section) => section.key === 'skills')).toBe(true)
  })

  it('warns instead of throwing when the header is thin', () => {
    const parsed = parseResumeText('Just a line about work.')
    expect(parsed.email).toBe('')
    expect(parsed.warnings.length).toBeGreaterThan(0)
    expect(parsed.warnings.join(' ')).toContain('email')
  })

  it('picks up role vocabulary mentioned in bullets, not only in the skills list', () => {
    const parsed = parseResumeText(
      `Sam Rao\nsam@example.com\n\nExperience\n- Shipped a Next.js dashboard on Node.js and PostgreSQL.`,
    )
    expect(parsed.skills).toEqual(expect.arrayContaining(['next.js', 'node.js', 'postgresql']))
  })
})

describe('tailorResume', () => {
  const keywords = ['react', 'node.js', 'typescript', 'aws']

  function tailor() {
    return tailorResume({
      parsed: parseResumeText(RESUME),
      original: RESUME,
      profile,
      job,
      keywords,
    })
  }

  it('is deterministic for the same inputs', () => {
    expect(tailor()).toEqual(tailor())
  })

  it('rebuilds the resume from the parsed sections and the job vocabulary', () => {
    const result = tailor()

    expect(result.contentMd).toContain('# Asha Menon')
    expect(result.contentMd).toContain('## Summary')
    expect(result.contentMd).toContain('Targeting Senior Full Stack Engineer at Kavery Logistics')
    expect(result.contentMd).toContain('## Experience')
    expect(result.contentMd).toContain('Built a payments dashboard in React.')
    expect(result.matched).toEqual(expect.arrayContaining(['react', 'node.js', 'typescript']))
    expect(result.gaps).toContain('aws')
  })

  it('does not inject a keyword the resume cannot support', () => {
    const result = tailor()
    expect(result.contentMd).not.toContain('AWS')
    expect(result.suggestions.join(' ')).toContain('Add aws')
  })

  it('puts the matched skills first', () => {
    const result = tailor()
    const skillsBlock = result.contentMd.split('## Skills')[1]?.split('##')[0] ?? ''
    expect(skillsBlock.indexOf('React')).toBeLessThan(skillsBlock.indexOf('PostgreSQL'))
  })

  it('falls back to the original text when no headings are recognised', () => {
    const plain = 'I write code and talk to people about it.'
    const result = tailorResume({
      parsed: parseResumeText(plain),
      original: plain,
      profile,
      job,
      keywords,
    })
    expect(result.contentMd).toContain(plain)
    expect(result.contentMd).toContain('## Summary')
  })
})

describe('buildInterviewPack', () => {
  const input = {
    roleFamily: 'FULLSTACK' as const,
    jobTitle: 'Senior Full Stack Engineer',
    company: 'Kavery Logistics',
    description: 'React, Node.js and TypeScript.',
    matchedKeywords: ['react', 'node.js'],
    answers: {
      noticePeriod: '30 days',
      startAvailability: 'March 2027',
      workAuthorization: 'Indian citizen',
      relocate: 'Open to Chennai',
    },
    city: 'Chennai',
  }

  it('is deterministic and covers every category', () => {
    const first = buildInterviewPack(input)
    const second = buildInterviewPack(input)

    expect(first).toEqual(second)
    const categories = new Set(first.questions.map((question) => question.category))
    expect(categories).toEqual(new Set(['behavioral', 'technical', 'role', 'logistics']))
  })

  it('names the job and company in role questions', () => {
    const pack = buildInterviewPack(input)
    const text = pack.questions.map((question) => question.question).join(' ')
    expect(text).toContain('Kavery Logistics')
    expect(text).toContain('Senior Full Stack Engineer')
  })

  it('turns vault answers into logistics prompts, quoting the answer', () => {
    const pack = buildInterviewPack(input)
    const logistics = pack.questions.filter((question) => question.category === 'logistics')
    expect(logistics).toHaveLength(4)
    expect(logistics.map((question) => question.hint).join(' ')).toContain('30 days')
    expect(logistics.map((question) => question.hint).join(' ')).toContain('March 2027')
  })

  it('switches the technical questions with the role family', () => {
    const java = buildInterviewPack({ ...input, roleFamily: 'JAVA' })
    const laravel = buildInterviewPack({ ...input, roleFamily: 'LARAVEL' })
    const javaText = java.questions.map((question) => question.question).join(' ')
    const laravelText = laravel.questions.map((question) => question.question).join(' ')
    expect(javaText).toContain('JVM')
    expect(laravelText).toContain('Eloquent')
  })

  it('does not invent logistics questions when the vault is empty', () => {
    const pack = buildInterviewPack({ ...input, answers: {} })
    expect(pack.questions.some((question) => question.category === 'logistics')).toBe(false)
  })
})

describe('resume file content types', () => {
  it('stores a client-supplied HTML type as plain text', () => {
    expect(normalizeResumeMimeType('cv.html', 'text/html')).toBe('text/plain')
    expect(normalizeResumeMimeType('cv.txt', 'text/html')).toBe('text/plain')
  })

  it('trusts the extension for PDF and DOCX uploads', () => {
    expect(normalizeResumeMimeType('cv.pdf', 'text/html')).toBe('application/pdf')
    expect(normalizeResumeMimeType('cv.docx', 'application/octet-stream')).toBe(DOCX_MIME)
    expect(normalizeResumeMimeType('cv.bin', 'application/octet-stream')).toBe(
      'application/octet-stream',
    )
  })

  it('never renders HTML inline and only previews PDF or plain text', () => {
    expect(inlineResumeMimeType('text/html')).toBe('text/plain; charset=utf-8')
    expect(inlineResumeMimeType('text/markdown')).toBe('text/plain; charset=utf-8')
    expect(inlineResumeMimeType('application/pdf')).toBe('application/pdf')
    expect(inlineResumeMimeType(DOCX_MIME)).toBe('application/octet-stream')
  })
})
