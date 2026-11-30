// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The fill engine is a classic script injected into a live page. These tests
 * run it in jsdom against a form that contains every decoy a real ATS uses:
 * a password field, a hidden token, a search box, a checkbox, a free-text
 * question, and two buttons.
 */

const source = readFileSync(join(process.cwd(), 'extension', 'engine.js'), 'utf8')

type Engine = {
  plan: (root: Document, answers: Record<string, string>, options?: { overwrite?: boolean }) => PlanItem[]
  serialise: (items: PlanItem[]) => SerialisedItem[]
  apply: (items: PlanItem[]) => { filled: number; skipped: number; refused: number; diff: DiffItem[] }
  isSubmitControl: (el: Element | null) => boolean
  kindFor: (el: Element) => string | null
}

type PlanItem = { key: string; action: string; value: string; el: HTMLInputElement; label: string }
type SerialisedItem = { key: string; action: string; value: string; label: string }
type DiffItem = { key: string; label: string; before: string; after: string }

const ANSWERS = {
  firstName: 'Asha',
  lastName: 'Menon',
  email: 'asha@example.com',
  phone: '+91 90000 11111',
  city: 'Chennai',
  linkedin: 'https://www.linkedin.com/in/asha',
  noticePeriod: '30 days',
  currentCtc: '18 LPA',
  expectedCtc: '26 LPA',
  whyCompany: 'This must never be typed in.',
}

let engine: Engine

beforeAll(() => {
  // jsdom has no layout, so every element reports zero client rects. Give the
  // engine something to measure; display:none is still honoured separately.
  Element.prototype.getClientRects = function () {
    return [{ width: 200, height: 24, top: 0, left: 0, right: 200, bottom: 24 }] as unknown as DOMRectList
  }

  new Function(source)()

  engine = (globalThis as unknown as { CPEngine: Engine }).CPEngine
  expect(engine).toBeTruthy()
})

beforeEach(() => {
  document.body.innerHTML = `
    <form id="application">
      <label for="first_name">First name</label>
      <input id="first_name" name="first_name" type="text" />

      <label for="last_name">Last name</label>
      <input id="last_name" name="last_name" type="text" />

      <label for="email">Email address</label>
      <input id="email" name="email" type="email" />

      <label for="phone">Phone number</label>
      <input id="phone" name="phone" type="tel" />

      <label for="city">Current city</label>
      <input id="city" name="city" type="text" />

      <label for="linkedin">LinkedIn profile</label>
      <input id="linkedin" name="linkedin" type="url" />

      <label for="notice">Notice period</label>
      <input id="notice" name="notice" type="text" />

      <label for="current_ctc">Current CTC</label>
      <input id="current_ctc" name="current_ctc" type="text" />

      <label for="expected_ctc">Expected CTC</label>
      <input id="expected_ctc" name="expected_ctc" type="text" />

      <label for="why">Why do you want to work here?</label>
      <textarea id="why" name="why"></textarea>

      <label for="password">Portal password</label>
      <input id="password" name="password" type="password" />

      <input name="q" type="search" placeholder="Search jobs" />
      <input name="csrf" type="hidden" value="abc123" />

      <label><input type="checkbox" name="newsletter" /> Newsletter</label>

      <button type="submit" id="submit">Submit application</button>
      <button type="button" id="cancel">Cancel</button>
    </form>

    <div style="display: none">
      <label for="hidden_field">Expected salary</label>
      <input id="hidden_field" name="hidden_field" type="text" />
    </div>
  `
  ;(window as unknown as { __submitted?: boolean }).__submitted = false

  document.getElementById('submit')!.addEventListener('click', () => {
    ;(window as unknown as { __submitted?: boolean }).__submitted = true
  })
})

describe('planning', () => {
  it('recognises the contact fields and the salary questions', () => {
    const plan = engine.serialise(engine.plan(document, ANSWERS))
    const keys = plan.filter((item) => item.action === 'fill').map((item) => item.key)

    expect(keys).toContain('firstName')
    expect(keys).toContain('lastName')
    expect(keys).toContain('email')
    expect(keys).toContain('phone')
    expect(keys).toContain('city')
    expect(keys).toContain('linkedin')
    expect(keys).toContain('noticePeriod')
    expect(keys).toContain('currentCtc')
    expect(keys).toContain('expectedCtc')
  })

  it('never plans the password, search, hidden, or checkbox fields', () => {
    const plan = engine.serialise(engine.plan(document, ANSWERS))
    const keys = plan.map((item) => item.key)
    expect(keys).not.toContain('password')
    // The hidden "Expected salary" field is display:none, so it is not visible.
    expect(plan.some((item) => item.label.startsWith('Expected salary'))).toBe(false)
  })

  it('marks the free-text question as manual, never fill', () => {
    const plan = engine.serialise(engine.plan(document, ANSWERS))
    const why = plan.find((item) => item.key === 'whyCompany')
    expect(why?.action).toBe('manual')
  })

  it('leaves a field that already has a value alone', () => {
    ;(document.getElementById('email') as HTMLInputElement).value = 'typed@example.com'
    const plan = engine.serialise(engine.plan(document, ANSWERS))
    const email = plan.find((item) => item.key === 'email')
    expect(email?.action).toBe('skip-filled')
  })

  it('will overwrite when explicitly asked', () => {
    ;(document.getElementById('email') as HTMLInputElement).value = 'typed@example.com'
    const plan = engine.serialise(engine.plan(document, ANSWERS, { overwrite: true }))
    expect(plan.find((item) => item.key === 'email')?.action).toBe('fill')
  })

  it('honours a label it has never seen through the name attribute', () => {
    expect(engine.kindFor(document.createElement('input'))).toBeNull()
    const input = document.querySelector('input[name="first_name"]') as HTMLInputElement
    expect(engine.kindFor(input)).toBe('firstName')
  })
})

describe('applying', () => {
  it('types the values and reports a diff', () => {
    const outcome = engine.apply(engine.plan(document, ANSWERS))
    expect(outcome.filled).toBeGreaterThanOrEqual(9)
    expect((document.getElementById('first_name') as HTMLInputElement).value).toBe('Asha')
    expect((document.getElementById('last_name') as HTMLInputElement).value).toBe('Menon')
    expect((document.getElementById('email') as HTMLInputElement).value).toBe('asha@example.com')
    expect((document.getElementById('phone') as HTMLInputElement).value).toBe('+91 90000 11111')
    expect((document.getElementById('city') as HTMLInputElement).value).toBe('Chennai')
    expect((document.getElementById('notice') as HTMLInputElement).value).toBe('30 days')
    expect(outcome.diff.length).toBe(outcome.filled)
  })

  it('never writes the password, hidden token, checkbox, or free text', () => {
    engine.apply(engine.plan(document, ANSWERS))
    expect((document.getElementById('password') as HTMLInputElement).value).toBe('')
    expect((document.getElementById('why') as HTMLTextAreaElement).value).toBe('')
    expect((document.querySelector('input[name="csrf"]') as HTMLInputElement).value).toBe('abc123')
    expect((document.querySelector('input[name="newsletter"]') as HTMLInputElement).checked).toBe(false)
    expect((document.querySelector('input[name="q"]') as HTMLInputElement).value).toBe('')
  })

  it('does not click, submit, or fire the submit handler', () => {
    engine.apply(engine.plan(document, ANSWERS))
    expect((window as unknown as { __submitted?: boolean }).__submitted).toBe(false)
  })

  it('dispatches input and change events so frameworks notice', () => {
    let inputEvents = 0
    let changeEvents = 0
    const email = document.getElementById('email') as HTMLInputElement
    email.addEventListener('input', () => (inputEvents += 1))
    email.addEventListener('change', () => (changeEvents += 1))

    engine.apply(engine.plan(document, ANSWERS))
    expect(inputEvents).toBe(1)
    expect(changeEvents).toBe(1)
  })

  it('fills a select when the option text matches', () => {
    document.body.innerHTML = `
      <label for="notice">Notice period</label>
      <select id="notice" name="notice">
        <option value="">Choose</option>
        <option value="immediate">Immediate</option>
        <option value="30">30 days</option>
      </select>
    `
    engine.apply(engine.plan(document, ANSWERS))
    expect((document.getElementById('notice') as HTMLSelectElement).value).toBe('30')
  })

  it('refuses a submit control even if it somehow reaches apply', () => {
    const submit = document.getElementById('submit')!
    const fake = [{ key: 'email', action: 'fill', value: 'x', el: submit as unknown as HTMLInputElement, label: 'Email' }]
    const outcome = engine.apply(fake)
    expect(outcome.filled).toBe(0)
    expect(outcome.refused).toBe(1)
  })
})

describe('submit detection', () => {
  it('flags buttons and submit inputs, not text fields', () => {
    expect(engine.isSubmitControl(document.getElementById('submit'))).toBe(true)
    expect(engine.isSubmitControl(document.getElementById('cancel'))).toBe(false)
    expect(engine.isSubmitControl(document.getElementById('email'))).toBe(false)
    expect(engine.isSubmitControl(null)).toBe(false)
  })

  it('flags anything whose text reads like an apply button', () => {
    const button = document.createElement('button')
    button.textContent = 'Apply now'
    expect(engine.isSubmitControl(button)).toBe(true)

    const link = document.createElement('a')
    link.setAttribute('role', 'button')
    link.textContent = 'Continue'
    expect(engine.isSubmitControl(link)).toBe(true)
  })
})

describe('structural guarantees', () => {
  it('has no code path that clicks, submits, navigates, or sends data', () => {
    expect(source).not.toMatch(/\.click\s*\(/)
    expect(source).not.toMatch(/\.submit\s*\(/)
    expect(source).not.toMatch(/\.requestSubmit\s*\(/)
    expect(source).not.toMatch(/\bfetch\s*\(/)
    expect(source).not.toMatch(/XMLHttpRequest/)
    expect(source).not.toMatch(/location\s*\.\s*(href|assign|replace)/)
    expect(source).not.toMatch(/window\s*\.\s*open/)
  })
})
