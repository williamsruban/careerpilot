import { describe, expect, it } from 'vitest'
import {
  canonicalUrl,
  dedupeKeyFor,
  hostOf,
  isBlockedForFetch,
  NEVER_FETCH,
  parseJobPostingHtml,
  sourceFromUrl,
  stripHtml,
} from '@/lib/capture'

describe('LinkedIn is never fetched', () => {
  it('blocks linkedin.com and every subdomain', () => {
    for (const url of [
      'https://www.linkedin.com/jobs/view/123',
      'https://linkedin.com/jobs/view/123',
      'https://in.linkedin.com/jobs/view/123',
    ]) {
      expect(isBlockedForFetch(url)).toBe(true)
    }
  })

  it('does not block sites that merely mention LinkedIn', () => {
    expect(isBlockedForFetch('https://boards.greenhouse.io/acme/jobs/1')).toBe(false)
    expect(isBlockedForFetch('https://notlinkedin.com/jobs/1')).toBe(false)
  })

  it('treats garbage as blocked', () => {
    expect(isBlockedForFetch('not a url')).toBe(true)
  })

  it('keeps the list short and explicit', () => {
    expect([...NEVER_FETCH].every((host) => host.includes('linkedin'))).toBe(true)
  })
})

describe('canonicalUrl', () => {
  it('strips tracking parameters', () => {
    const url = canonicalUrl(
      'https://boards.greenhouse.io/acme/jobs/42?utm_source=linkedin&utm_medium=social&gh_src=abc',
    )
    expect(url).toBe('https://boards.greenhouse.io/acme/jobs/42')
  })

  it('normalises a LinkedIn job url to its id', () => {
    expect(canonicalUrl('https://www.linkedin.com/jobs/view/3891234567/?trk=public_jobs')).toBe(
      'https://www.linkedin.com/jobs/view/3891234567',
    )
  })

  it('drops the hash and trailing slash and lowercases the host', () => {
    expect(canonicalUrl('https://Example.COM/Jobs/1/#apply')).toBe('https://example.com/Jobs/1')
  })

  it('survives a non-url by trimming and lowercasing', () => {
    expect(canonicalUrl('  Not A URL  ')).toBe('not a url')
  })
})

describe('dedupeKeyFor', () => {
  it('is stable across tracking noise', () => {
    const a = dedupeKeyFor({ url: 'https://x.com/jobs/1?utm_source=a' })
    const b = dedupeKeyFor({ url: 'https://x.com/jobs/1?ref=b' })
    expect(a).toBe(b)
    expect(a).toHaveLength(32)
  })

  it('differs for different postings', () => {
    expect(dedupeKeyFor({ url: 'https://x.com/jobs/1' })).not.toBe(
      dedupeKeyFor({ url: 'https://x.com/jobs/2' }),
    )
  })
})

describe('sourceFromUrl', () => {
  it('recognises the major ATS hosts', () => {
    expect(sourceFromUrl('https://boards.greenhouse.io/acme/jobs/1')).toBe('greenhouse')
    expect(sourceFromUrl('https://jobs.lever.co/acme/1')).toBe('lever')
    expect(sourceFromUrl('https://jobs.ashbyhq.com/acme/1')).toBe('ashby')
    expect(sourceFromUrl('https://acme.myworkdayjobs.com/en-US/x/job/1')).toBe('workday')
    expect(sourceFromUrl('https://www.linkedin.com/jobs/view/1')).toBe('linkedin')
  })

  it('falls back to the bare host', () => {
    expect(sourceFromUrl('https://careers.example.com/1')).toBe('careers.example.com')
  })
})

describe('hostOf', () => {
  it('returns a lowercased host or null', () => {
    expect(hostOf('https://WWW.Example.com/x')).toBe('www.example.com')
    expect(hostOf('nope')).toBeNull()
  })
})

describe('stripHtml', () => {
  it('turns block tags into blank lines and decodes entities', () => {
    const text = stripHtml('<p>Hello &amp; welcome</p><p>Second&nbsp;line</p><script>bad()</script>')
    expect(text).toContain('Hello & welcome')
    expect(text).toContain('Second line')
    expect(text).not.toContain('bad()')
    expect(text).toContain('Hello & welcome\n\nSecond')
  })
})

describe('parseJobPostingHtml', () => {
  const jsonLd = (data: unknown) =>
    `<html><head><script type="application/ld+json">${JSON.stringify(data)}</script></head><body></body></html>`

  it('reads a schema.org JobPosting', () => {
    const html = jsonLd({
      '@context': 'https://schema.org',
      '@type': 'JobPosting',
      title: 'Full Stack Engineer',
      datePosted: '2026-11-25',
      hiringOrganization: { '@type': 'Organization', name: 'Kavery Logistics' },
      jobLocation: {
        '@type': 'Place',
        address: { addressLocality: 'Chennai', addressRegion: 'TN', addressCountry: 'IN' },
      },
      description: '<p>Build things with <b>React</b> and Node.</p>',
    })

    const job = parseJobPostingHtml(html, 'https://boards.greenhouse.io/kavery/jobs/1')
    expect(job).not.toBeNull()
    expect(job!.title).toBe('Full Stack Engineer')
    expect(job!.company).toBe('Kavery Logistics')
    expect(job!.location).toContain('Chennai')
    expect(job!.descriptionMd).toContain('React')
    expect(job!.descriptionMd).not.toContain('<b>')
    expect(job!.postedAt?.toISOString().slice(0, 10)).toBe('2026-11-25')
  })

  it('marks a telecommute posting as Remote', () => {
    const html = jsonLd({
      '@type': 'JobPosting',
      title: 'Backend Engineer',
      jobLocationType: 'TELECOMMUTE',
      hiringOrganization: { name: 'Far Away' },
      description: 'Laravel and PHP.',
    })
    const job = parseJobPostingHtml(html, 'https://example.com/jobs/1')
    expect(job!.location).toBe('Remote')
    expect(job!.remote).toBe(true)
  })

  it('handles a @graph wrapper', () => {
    const html = jsonLd({
      '@context': 'https://schema.org',
      '@graph': [{ '@type': 'JobPosting', title: 'Java Engineer', hiringOrganization: { name: 'Acme' } }],
    })
    expect(parseJobPostingHtml(html, 'https://acme.com/1')!.title).toBe('Java Engineer')
  })

  it('falls back to the page title without inventing a description', () => {
    const html = '<html><head><title>Senior Laravel Developer | LinkedIn</title></head><body></body></html>'
    const job = parseJobPostingHtml(html, 'https://example.com/jobs/9')
    expect(job!.title).toBe('Senior Laravel Developer')
    expect(job!.descriptionMd).toBe('')
  })

  it('returns null when there is nothing to read', () => {
    expect(parseJobPostingHtml('<html><body>nope</body></html>', 'https://x.com/1')).toBeNull()
  })

  it('skips a broken JSON-LD block and tries the next', () => {
    const html = `<html><head>
      <script type="application/ld+json">{ not json </script>
      <script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Second Try' })}</script>
      </head><body></body></html>`
    expect(parseJobPostingHtml(html, 'https://x.com/1')!.title).toBe('Second Try')
  })
})
