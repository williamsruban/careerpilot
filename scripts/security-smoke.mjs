/**
 * Live security smoke test.
 *
 * Run the production build on port 3101, then:
 *   node scripts/security-smoke.mjs
 *
 * It covers the four classes the brief names:
 *   - unauthorized access: no session means 401 on every private surface
 *   - privilege escalation: a customer cannot use the admin API or role field
 *   - IDOR: another account's ids answer 404 and stay untouched
 *   - data leakage: lists, export and admin payloads only contain the owner's data
 *
 * It uses two throwaway accounts and removes them in a finally block. The
 * database is the local SQLite file used by `next start`; do not point this at
 * production.
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const BASE = process.env.SMOKE_BASE || 'http://localhost:3101'
const stamp = Date.now()
const password = 'correct horse battery'

const require = createRequire(new URL('../package.json', import.meta.url))
const Database = require('better-sqlite3')
const db = new Database(fileURLToPath(new URL('../prisma/dev.db', import.meta.url)))

function newJar() {
  return { cookie: '' }
}

async function call(jar, path, { method = 'GET', body, headers = {}, redirect = 'follow' } = {}) {
  const requestHeaders = { ...headers }
  if (body !== undefined) requestHeaders['content-type'] = 'application/json'
  if (jar.cookie) requestHeaders.cookie = jar.cookie
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect,
  })
  const setCookies = response.headers.getSetCookie?.() ?? []
  if (setCookies.length) jar.cookie = setCookies.map((value) => value.split(';')[0]).join('; ')
  const text = await response.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  return { status: response.status, data, headers: response.headers }
}

const checks = []
function check(name, ok, detail = '') {
  checks.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`)
}

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${BASE}/login`)
      if (response.ok) return
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error(`server did not start at ${BASE}`)
}

await waitForServer()

const alice = newJar()
const bob = newJar()
const anonymous = newJar()
const aliceEmail = `sec-alice-${stamp}@example.com`
const bobEmail = `sec-bob-${stamp}@example.com`
let aliceId = ''
let bobId = ''
let aliceJob = ''
let bobJob = ''
let aliceApplication = ''
let bobApplication = ''
let aliceResume = ''
let aliceAlert = ''
let aliceToken = ''

try {
  const a = await call(alice, '/api/auth/register', {
    method: 'POST',
    body: { name: 'Security Alice', email: aliceEmail, password, confirmPassword: password, acceptTerms: true, role: 'ADMIN' },
  })
  const b = await call(bob, '/api/auth/register', {
    method: 'POST',
    body: { name: 'Security Bob', email: bobEmail, password, confirmPassword: password, acceptTerms: true },
  })
  check('register two test accounts', a.status === 201 && b.status === 201, `${a.status}/${b.status}`)

  aliceId = db.prepare('select id from User where email = ?').get(aliceEmail)?.id
  bobId = db.prepare('select id from User where email = ?').get(bobEmail)?.id
  check('a role sent to registration is ignored', db.prepare('select role from User where id = ?').get(aliceId).role === 'USER')

  // --- Unauthorized access ------------------------------------------------
  const privateGets = [
    '/api/applications',
    '/api/alerts',
    '/api/resumes',
    '/api/extension/tokens',
    '/api/data/export',
    '/api/admin/users',
    '/api/admin/audit',
  ]
  let allGuarded = true
  const unguarded = []
  for (const path of privateGets) {
    const response = await call(anonymous, path)
    if (response.status !== 401) {
      allGuarded = false
      unguarded.push(`${path}=${response.status}`)
    }
  }
  check('every private GET rejects an anonymous caller with 401', allGuarded, unguarded.join(', '))

  const anonProfile = await call(anonymous, '/api/profile', { method: 'PUT', body: { fullName: 'Anonymous' } })
  const anonSettings = await call(anonymous, '/api/settings', { method: 'PATCH', body: { key: 'autofill.dailyCap', value: '1' } })
  const anonCheckout = await call(anonymous, '/api/billing/checkout', { method: 'POST', body: { offerId: 'PRO_MONTHLY' } })
  const anonPatch = await call(anonymous, '/api/alerts/anything', { method: 'PATCH', body: { read: true } })
  check(
    'anonymous mutations are rejected',
    anonProfile.status === 401 &&
      anonSettings.status === 401 &&
      anonCheckout.status === 401 &&
      anonPatch.status === 401,
    `${anonProfile.status}/${anonSettings.status}/${anonCheckout.status}/${anonPatch.status}`,
  )

  // --- Privilege escalation -----------------------------------------------
  const promoAttempt = await call(bob, `/api/admin/users/${bobId}`, {
    method: 'PATCH',
    body: { role: 'ADMIN' },
  })
  check('a customer cannot promote themselves through the admin API', promoAttempt.status === 403, String(promoAttempt.status))
  check('the promotion attempt left the role alone', db.prepare('select role from User where id = ?').get(bobId).role === 'USER')

  const bobAdminList = await call(bob, '/api/admin/users')
  const bobAudit = await call(bob, '/api/admin/audit')
  check('a customer cannot read accounts or the audit log', bobAdminList.status === 403 && bobAudit.status === 403)

  // Promote Alice directly, as the smoke script cannot know the passphrase.
  db.prepare("update User set role = 'ADMIN' where id = ?").run(aliceId)
  const adminList = await call(alice, '/api/admin/users')
  check('an admin can list accounts', adminList.status === 200 && Array.isArray(adminList.data?.users))
  const adminJson = JSON.stringify(adminList.data)
  check(
    'admin payloads contain no password or token secrets',
    !adminJson.includes('passwordHash') && !adminJson.includes('tokenHash') && !adminJson.includes('sessionVersion'),
  )

  // --- Seed owned rows ----------------------------------------------------
  async function createJob(jar, title) {
    const response = await call(jar, '/api/jobs', {
      method: 'POST',
      body: {
        url: `https://example.com/jobs/${encodeURIComponent(title)}`,
        title,
        company: 'Security Test Co',
        description: 'A deterministic test posting used by the security smoke.',
      },
    })
    return response
  }

  const aJob = await createJob(alice, `Alpha Secret Role ${stamp}`)
  const bJob = await createJob(bob, `Beta Secret Role ${stamp}`)
  aliceJob = aJob.data?.id
  bobJob = bJob.data?.id
  check('both accounts create their own job', aJob.status === 201 && bJob.status === 201, `${aJob.status}/${bJob.status}`)

  const aApp = await call(alice, '/api/applications', { method: 'POST', body: { jobId: aliceJob } })
  const bApp = await call(bob, '/api/applications', { method: 'POST', body: { jobId: bobJob } })
  aliceApplication = aApp.data?.id
  bobApplication = bApp.data?.id
  check('both accounts create their own application', aApp.status === 201 && bApp.status === 201)

  const aResume = await call(alice, '/api/resumes', {
    method: 'POST',
    body: {
      name: 'Alice resume',
      content: 'Alice builds secure web applications with TypeScript and Postgres. '.repeat(2),
    },
  })
  aliceResume = aResume.data?.resume?.id
  check('Alice creates a resume', aResume.status === 201 && Boolean(aliceResume), JSON.stringify(aResume.data))

  // --- Resume file preview (inline vs download) ---------------------------
  const groupId = db.prepare('select groupId from ResumeVariant where id = ?').get(aliceResume)?.groupId
  const fileText = [
    'Alice Upload',
    'asha@example.com',
    '',
    'Skills',
    'TypeScript, PostgreSQL',
    '',
    'Experience',
    '- Built secure APIs.',
  ].join('\n')
  const uploadForm = new FormData()
  uploadForm.set('name', 'Alice upload')
  uploadForm.set('groupId', groupId)
  uploadForm.set('file', new Blob([fileText], { type: 'text/plain' }), 'alice-resume.txt')
  const uploadResponse = await fetch(`${BASE}/api/resumes`, {
    method: 'POST',
    headers: { cookie: alice.cookie },
    body: uploadForm,
  })
  const uploadData = await uploadResponse.json().catch(() => ({}))
  const uploadedId = uploadData?.resume?.id
  check(
    'Alice uploads a resume file as a new version',
    uploadResponse.status === 201 && Boolean(uploadedId),
    JSON.stringify(uploadData),
  )

  const inlineFile = await fetch(`${BASE}/api/resumes/${uploadedId}/file?inline=1`, {
    headers: { cookie: alice.cookie },
  })
  const inlineBody = await inlineFile.text()
  check(
    'the uploaded file is previewed inline with its original bytes',
    inlineFile.status === 200 &&
      inlineFile.headers.get('content-disposition')?.startsWith('inline;') === true &&
      inlineFile.headers.get('content-type')?.startsWith('text/plain') === true &&
      inlineBody === fileText,
    `${inlineFile.status} ${inlineFile.headers.get('content-disposition')}`,
  )

  const downloadFile = await fetch(`${BASE}/api/resumes/${uploadedId}/file`, {
    headers: { cookie: alice.cookie },
  })
  check(
    'the same file downloads as an attachment by default',
    downloadFile.status === 200 &&
      downloadFile.headers.get('content-disposition')?.startsWith('attachment;') === true,
    `${downloadFile.status} ${downloadFile.headers.get('content-disposition')}`,
  )

  const stolenFile = await call(bob, `/api/resumes/${uploadedId}/file`)
  check('another account cannot read the uploaded file', stolenFile.status === 404, String(stolenFile.status))

  const aToken = await call(alice, '/api/extension/tokens', { method: 'POST', body: { name: 'Security smoke' } })
  aliceToken = aToken.data?.token
  const bToken = await call(bob, '/api/extension/tokens', { method: 'POST', body: { name: 'Security smoke Bob' } })
  const bobToken = bToken.data?.token

  const now = new Date().toISOString()
  aliceAlert = `alert_${stamp}`
  db.prepare(
    `insert into Alert (id, userId, kind, dedupeKey, title, body, href, advanced, dueAt, createdAt, updatedAt)
     values (?, ?, 'DEADLINE_DUE', ?, ?, 'Security smoke alert', '/jobs/x', 0, ?, datetime('now'), datetime('now'))`,
  ).run(aliceAlert, aliceId, `deadline:${aliceAlert}`, `Alice alert ${stamp}`, now)

  // --- IDOR ---------------------------------------------------------------
  const caseChecks = [
    ['GET', `/api/resumes/${aliceResume}`, undefined],
    ['PATCH', `/api/resumes/${aliceResume}`, { name: 'Hijacked' }],
    ['PATCH', `/api/applications/${aliceApplication}`, { status: 'REJECTED' }],
    ['PATCH', `/api/alerts/${aliceAlert}`, { dismissed: true }],
    ['DELETE', `/api/extension/tokens/${aToken.data?.tokenView?.id}`, undefined],
  ]
  const idorFailures = []
  for (const [method, path, body] of caseChecks) {
    const response = await call(bob, path, { method, body })
    if (response.status !== 404) idorFailures.push(`${method} ${path}=${response.status}`)
  }
  check('another account’s ids answer 404 on every resource', idorFailures.length === 0, idorFailures.join(', '))

  check(
    'the failed IDOR writes changed nothing',
    db.prepare('select name from ResumeVariant where id = ?').get(aliceResume).name === 'Alice resume' &&
      db.prepare('select status from Application where id = ?').get(aliceApplication).status !== 'REJECTED' &&
      db.prepare('select dismissedAt from Alert where id = ?').get(aliceAlert).dismissedAt === null &&
      db.prepare('select revokedAt from ExtensionToken where id = ?').get(aToken.data?.tokenView?.id).revokedAt === null,
  )

  const ownerPatch = await call(alice, `/api/alerts/${aliceAlert}`, { method: 'PATCH', body: { read: true } })
  check('the owner can still update their own alert', ownerPatch.status === 200)

  // --- Data leakage -------------------------------------------------------
  const aliceExport = await call(alice, '/api/data/export')
  const exportText = JSON.stringify(aliceExport.data)
  check(
    'export contains the owner’s job and not the other account’s job',
    aliceExport.status === 200 &&
      exportText.includes(`Alpha Secret Role ${stamp}`) &&
      !exportText.includes(`Beta Secret Role ${stamp}`),
  )
  check('export carries no user table or token hash', !exportText.includes('passwordHash') && !exportText.includes('tokenHash'))

  const bobApps = await call(bob, '/api/applications')
  check(
    'an application list only contains its owner’s rows',
    bobApps.status === 200 &&
      !JSON.stringify(bobApps.data).includes(`Alpha Secret Role ${stamp}`) &&
      JSON.stringify(bobApps.data).includes(`Beta Secret Role ${stamp}`),
  )

  const bobAlerts = await call(bob, '/api/alerts')
  check(
    'an alert list only contains its owner’s alerts',
    bobAlerts.status === 200 && !JSON.stringify(bobAlerts.data).includes(`Alice alert ${stamp}`),
  )

  await call(alice, '/api/answers', { method: 'PUT', body: { 'Security answer': `alice-${stamp}` } })
  await call(bob, '/api/answers', { method: 'PUT', body: { 'Security answer': `bob-${stamp}` } })
  const aliceVault = await call(alice, '/api/answers', { headers: { authorization: `Bearer ${aliceToken}` } })
  const bobVault = await call(bob, '/api/answers', { headers: { authorization: `Bearer ${bobToken}` } })
  check(
    'a device token reads only its owner’s vault',
    aliceVault.data?.answers?.['Security answer'] === `alice-${stamp}` &&
      bobVault.data?.answers?.['Security answer'] === `bob-${stamp}`,
    `${JSON.stringify(aliceVault.data)} / ${JSON.stringify(bobVault.data)}`,
  )

  // --- Wipe isolation -----------------------------------------------------
  const wipe = await call(alice, '/api/data/wipe', { method: 'POST', body: { confirm: 'DELETE' } })
  check('Alice can wipe only her own data', wipe.status === 200)
  check(
    'Bob’s job survived Alice’s wipe',
    db.prepare('select count(*) n from JobPosting where id = ?').get(bobJob).n === 1,
  )
  check(
    'Alice’s job was removed',
    db.prepare('select count(*) n from JobPosting where id = ?').get(aliceJob).n === 0,
  )
} finally {
  const ids = db.prepare('select id from User where email like ?').all(`sec-%-${stamp}@example.com`).map((row) => row.id)
  for (const id of ids) {
    const variantIds = db.prepare('select id from ResumeVariant where userId = ?').all(id).map((row) => row.id)
    for (const variantId of variantIds) {
      for (const table of ['ResumeFile', 'ResumeSkill']) {
        try {
          db.prepare(`delete from ${table} where resumeVariantId = ?`).run(variantId)
        } catch {
          // Table is absent on very old databases.
        }
      }
    }
    for (const table of [
      'Alert',
      'ResumeTailoring',
      'InterviewPack',
      'MatchScore',
      'Application',
      'JobPosting',
      'ResumeVariant',
      'SearchProfile',
      'AutofillRule',
      'EventLog',
      'Setting',
      'Profile',
      'ExtensionToken',
      'CheckoutOrder',
      'Invoice',
      'Payment',
      'Subscription',
      'PasswordResetToken',
      'EmailVerificationToken',
      'UsageTracking',
    ]) {
      try {
        db.prepare(`delete from ${table} where userId = ?`).run(id)
      } catch {
        // Table or column is absent on very old databases.
      }
    }
    db.prepare('delete from AuditLog where actorId = ? or targetId = ?').run(id, id)
  }
  db.prepare('delete from User where email like ?').run(`sec-%-${stamp}@example.com`)
  db.prepare('delete from RateLimitBucket').run()
  db.close()
}

const failed = checks.filter((entry) => !entry.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
if (failed.length) process.exitCode = 1
