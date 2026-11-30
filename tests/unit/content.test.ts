import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'

/**
 * Page-side capture, run against LinkedIn's current markup and against a
 * generic JobPosting page. Nothing here makes a request: capture only reads
 * the DOM that is already on screen.
 */

const source = readFileSync(join(process.cwd(), 'extension', 'content.js'), 'utf8')

type Capture = {
  title: string
  company: string
  location: string
  postedAt: string
  description: string
  url: string
}

function capture(html: string, url: string): Capture {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only' })
  dom.window.eval(source)
  return (dom.window as unknown as { CPSave: { capture: () => Capture } }).CPSave.capture()
}

const LONG_DESCRIPTION = `We are hiring a backend engineer to build REST APIs with Java and Spring Boot.
You will work with Hibernate, MySQL, and JWT authentication, and pair with the React team on the admin console.
${'More detail about the team and the product. '.repeat(6)}`

const LINKEDIN_SEARCH = `<!doctype html>
<html>
  <head><title>Acme Systems hiring Java Backend Developer in Chennai, Tamil Nadu, India | LinkedIn</title></head>
  <body>
    <div class="scaffold-layout__list">
      <span>How promoted jobs are ranked</span>
      <div class="job-card">Laravel Developer at Kavery Logistics, 2 hours ago</div>
    </div>
    <div class="scaffold-layout__detail">
      <div class="job-details-jobs-unified-top-card__job-title"><h1>Java Backend Developer</h1></div>
      <div class="job-details-jobs-unified-top-card__company-name"><a href="/company/acme">Acme Systems</a></div>
      <div class="job-details-jobs-unified-top-card__primary-description-container">
        <span class="tvm__text--low-emphasis">Chennai, Tamil Nadu, India</span>
        <span class="tvm__text--low-emphasis"> · 6 hours ago</span>
      </div>
      <div class="jobs-description-content__text">${LONG_DESCRIPTION}</div>
    </div>
  </body>
</html>`

const GENERIC_JSON_LD = `<!doctype html>
<html>
  <head>
    <script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'JobPosting',
      title: 'Laravel Developer',
      hiringOrganization: { '@type': 'Organization', name: 'Kavery Logistics' },
      jobLocation: { '@type': 'Place', address: { addressLocality: 'Chennai', addressRegion: 'TN' } },
      description: '<p>Laravel, PHP and MySQL.</p>',
    })}</script>
  </head>
  <body></body>
</html>`

describe('content.js capture', () => {
  it('reads the open LinkedIn job pane and canonicalises a search URL', () => {
    const job = capture(
      LINKEDIN_SEARCH,
      'https://www.linkedin.com/jobs/search/?currentJobId=3891234567&keywords=java',
    )

    expect(job.title).toBe('Java Backend Developer')
    expect(job.company).toBe('Acme Systems')
    expect(job.location).toBe('Chennai, Tamil Nadu, India')
    expect(job.description).toContain('Spring Boot')
    expect(job.description).not.toContain('Kavery Logistics')
    expect(job.url).toBe('https://www.linkedin.com/jobs/view/3891234567/')

    const ageHours = (Date.now() - new Date(job.postedAt).getTime()) / 3_600_000
    expect(ageHours).toBeGreaterThan(5.9)
    expect(ageHours).toBeLessThan(6.1)
  })

  it('keeps a direct LinkedIn job URL unchanged', () => {
    const job = capture(LINKEDIN_SEARCH, 'https://www.linkedin.com/jobs/view/3891234567/')
    expect(job.url).toBe('https://www.linkedin.com/jobs/view/3891234567/')
  })

  it('does not mistake a results page for a posting', () => {
    const job = capture(
      `<!doctype html>
<html>
  <head><title>99+ Full Stack Developer jobs in India | LinkedIn</title></head>
  <body>
    <h1>Jobs</h1>
    <div class="scaffold-layout__list">
      How promoted jobs are ranked. Full Stack Engineer HiroJet Greater Bengaluru Area.
      Full Stack Engineer Deloitte Hyderabad. Java Developer Whitefield Careers Bengaluru.
      ${'More search results on this page. '.repeat(12)}
    </div>
  </body>
</html>`,
      'https://www.linkedin.com/jobs/search/?keywords=Full%20Stack%20Developer&f_TPR=r86400',
    )

    expect(job.title).toBe('Full Stack Developer')
    expect(job.description).toBe('')
  })

  it('falls back to schema.org JobPosting on other job boards', () => {
    const job = capture(GENERIC_JSON_LD, 'https://boards.greenhouse.io/kavery/jobs/1')
    expect(job.title).toBe('Laravel Developer')
    expect(job.company).toBe('Kavery Logistics')
    expect(job.location).toContain('Chennai')
    expect(job.description).toBe('Laravel, PHP and MySQL.')
  })
})
