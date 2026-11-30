import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, chromium, type Browser, type Page } from '@playwright/test'

const root = process.cwd()
const fixture = readFileSync(join(root, 'tests', 'e2e', 'fake-ats.html'), 'utf8')

const ANSWERS = {
  firstName: 'Asha',
  lastName: 'Menon',
  preferredName: '',
  email: 'asha@example.com',
  phone: '+91 90000 11111',
  city: 'Chennai',
  linkedin: 'https://www.linkedin.com/in/asha',
  github: 'https://github.com/asha',
  portfolio: 'https://asha.dev',
  noticePeriod: '30 days',
  currentCtc: '18 LPA',
  expectedCtc: '26 LPA',
  workAuthorization: 'Indian citizen, no sponsorship needed',
  relocate: 'Open to Chennai and Bengaluru',
  startAvailability: 'March 2027',
  whyCompany: 'This should never be typed into the page.',
}

let server: ReturnType<typeof createServer>
let browser: Browser
let page: Page
let baseUrl: string

test.beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/submitted') {
      response.writeHead(200, { 'content-type': 'text/html' })
      response.end('<p>submitted</p>')
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(fixture)
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  baseUrl = `http://127.0.0.1:${port}/apply`

  // Use the Chrome already on this machine; fall back to Playwright's own
  // Chromium if the channel is unavailable.
  try {
    browser = await chromium.launch({ channel: 'chrome' })
  } catch {
    browser = await chromium.launch()
  }

  page = await browser.newPage()
})

test.afterAll(async () => {
  await browser?.close()
  await new Promise<void>((resolve) => server?.close(() => resolve()))
})

test('fills the form, skips decoys, and never submits', async () => {
  await page.goto(baseUrl)

  await page.addScriptTag({ path: join(root, 'extension', 'engine.js') })

  const dryRun = await page.evaluate((answers) => {
    const engine = (window as unknown as { CPEngine: any }).CPEngine
    const items = engine.plan(document, answers, { overwrite: false })
    return { plan: engine.serialise(items), count: items.length }
  }, ANSWERS)

  const fillable = dryRun.plan.filter((entry: any) => entry.action === 'fill')
  const manual = dryRun.plan.filter((entry: any) => entry.action === 'manual')

  // Fourteen fields, exactly.
  expect(fillable).toHaveLength(14)
  // The free-text question is surfaced, not filled.
  expect(manual.map((entry: any) => entry.key)).toContain('whyCompany')

  await page.evaluate((answers) => {
    const engine = (window as unknown as { CPEngine: any }).CPEngine
    const items = engine.plan(document, answers, { overwrite: false })
    return engine.apply(items)
  }, ANSWERS)

  const values = await page.evaluate(() => {
    const read = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value ?? null
    return {
      firstName: read('first_name'),
      lastName: read('last_name'),
      email: read('email'),
      phone: read('phone'),
      city: read('city'),
      linkedin: read('linkedin'),
      github: read('github'),
      portfolio: read('portfolio'),
      notice: read('notice'),
      currentCtc: read('current_ctc'),
      expectedCtc: read('expected_ctc'),
      authorization: read('authorization'),
      relocate: read('relocate'),
      start: read('start'),
      why: read('why'),
      password: read('password'),
      submitted: (window as unknown as { __submitted?: boolean }).__submitted ?? false,
      checkbox: (document.querySelector('input[name="newsletter"]') as HTMLInputElement).checked,
      hidden: (document.querySelector('input[name="csrf"]') as HTMLInputElement).value,
      search: (document.querySelector('input[name="q"]') as HTMLInputElement).value,
    }
  })

  expect(values.firstName).toBe('Asha')
  expect(values.lastName).toBe('Menon')
  expect(values.email).toBe('asha@example.com')
  expect(values.phone).toBe('+91 90000 11111')
  expect(values.city).toBe('Chennai')
  expect(values.linkedin).toBe('https://www.linkedin.com/in/asha')
  expect(values.github).toBe('https://github.com/asha')
  expect(values.portfolio).toBe('https://asha.dev')
  expect(values.notice).toBe('30 days')
  expect(values.currentCtc).toBe('18 LPA')
  expect(values.expectedCtc).toBe('26 LPA')
  expect(values.authorization).toBe('Indian citizen, no sponsorship needed')
  expect(values.relocate).toBe('Open to Chennai and Bengaluru')
  expect(values.start).toBe('March 2027')

  // Nothing touched that should not be.
  expect(values.why).toBe('')
  expect(values.password).toBe('')
  expect(values.checkbox).toBe(false)
  expect(values.hidden).toBe('abc123')
  expect(values.search).toBe('')

  // And the whole point: no submit.
  expect(values.submitted).toBe(false)
  expect(await page.evaluate(() => (window as unknown as { CPEngine: any }).CPEngine.isSubmitControl(document.getElementById('submit')))).toBe(true)
})

test('leaves a field alone when it already has a value', async () => {
  await page.goto(baseUrl)
  await page.addScriptTag({ path: join(root, 'extension', 'engine.js') })

  await page.fill('#email', 'typed-by-hand@example.com')

  const outcome = await page.evaluate((answers) => {
    const engine = (window as unknown as { CPEngine: any }).CPEngine
    const items = engine.plan(document, answers, { overwrite: false })
    const result = engine.apply(items)
    return { result, skippedKeys: items.filter((i: any) => i.action === 'skip-filled').map((i: any) => i.key) }
  }, ANSWERS)

  expect(outcome.skippedKeys).toContain('email')
  expect(await page.inputValue('#email')).toBe('typed-by-hand@example.com')
  expect(outcome.result.filled).toBe(13)
})
