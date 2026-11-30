#!/usr/bin/env node
/*
 * CareerPilot assist — the command-line half of autofill.
 *
 *   node cli/assist.mjs <url>          dry run: print the plan, change nothing
 *   node cli/assist.mjs <url> --fill   fill, print a diff, leave the tab open
 *
 * Deliberately narrow: one URL per invocation, no lists, no globs, no --all,
 * no timer, no submit. It opens the URL you typed, because you typed it.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

const SESSION = 'careerpilot-assist'

function die(message, code = 1) {
  console.error(`\n  ${message}\n`)
  process.exit(code)
}

function usage() {
  console.log(`
  CareerPilot assist

    node cli/assist.mjs <url>          dry run: print the field plan, change nothing
    node cli/assist.mjs <url> --fill   fill the fields, print a diff, stop there

  One URL per run. It never submits and never clicks a button.
  The tab is left open with the form filled for you to review and submit.
`)
}

const args = process.argv.slice(2)
if (args.includes('-h') || args.includes('--help') || args.length === 0) {
  usage()
  process.exit(0)
}

const forbidden = args.filter((arg) => /--all|--queue|--batch|^\*|\*$/.test(arg))
if (forbidden.length) {
  die(`Refused: "${forbidden[0]}". This tool fills one form at a time, on purpose.`)
}

const urls = args.filter((arg) => !arg.startsWith('--'))
if (urls.length === 0) die('Give it one URL. See --help.')
if (urls.length > 1) die('One URL per run. It will not work through a list.')

const target = urls[0]
let parsed
try {
  parsed = new URL(target)
} catch {
  die(`"${target}" is not a URL.`)
}
if (!['http:', 'https:'].includes(parsed.protocol)) die('Only http and https pages can be filled.')
if (/["'`\n\r]/.test(target)) die('That URL contains characters this tool will not pass through.')

const fill = args.includes('--fill')

// ---- answers, read straight from the local database ------------------------

function readAnswers() {
  const driver = process.env.DB_DRIVER || 'sqlite'
  if (driver !== 'sqlite') {
    die('The CLI reads the local SQLite file. With DB_DRIVER=libsql, use the browser extension instead.')
  }

  const dbPath = (process.env.DATABASE_URL || 'file:./prisma/dev.db').replace(/^file:/, '')
  let Database
  try {
    Database = requireBetterSqlite()
  } catch {
    die('better-sqlite3 is not installed. Run npm install first.')
  }

  let db
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true })
  } catch (error) {
    die(`Could not read ${dbPath}. Start the app once, then run npm run db:seed.`)
  }

  try {
    const row = db.prepare('SELECT answersJson FROM Profile WHERE id = ?').get('owner')
    if (!row) die('No profile yet. Seed the database, then fill in the answer vault.')
    return JSON.parse(row.answersJson || '{}')
  } finally {
    db.close()
  }
}

function requireBetterSqlite() {
  // createRequire keeps this file ESM while loading the CommonJS native module.
  const localRequire = createRequire(join(root, 'package.json'))
  return localRequire('better-sqlite3')
}

// ---- agent-browser ---------------------------------------------------------

function hasAgentBrowser() {
  const result = spawnSync('agent-browser', ['--version'], { encoding: 'utf8', shell: true })
  return result.status === 0 && /agent-browser/i.test(result.stdout || '')
}

function run(argsList) {
  const command = ['agent-browser', ...argsList.map((arg) => `"${arg}"`)].join(' ')
  try {
    return execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command], {
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
    }).trim()
  } catch (error) {
    const detail = `${error.stdout || ''}${error.stderr || ''}`.trim()
    die(`agent-browser failed.\n${detail.split('\n').slice(-6).join('\n')}`)
  }
}

function evalInPage(script) {
  const encoded = Buffer.from(script, 'utf8').toString('base64')
  const output = run(['--session', SESSION, 'eval', '-b', encoded])
  const start = output.indexOf('{')
  const end = output.lastIndexOf('}')
  if (start === -1 || end === -1) {
    die(`Could not read the page. agent-browser said:\n${output.split('\n').slice(-8).join('\n')}`)
  }
  try {
    return JSON.parse(output.slice(start, end + 1))
  } catch {
    die(`The page returned something I could not parse:\n${output.slice(0, 600)}`)
  }
}

// ---- main -----------------------------------------------------------------

if (!hasAgentBrowser()) {
  die(
    'agent-browser is not installed, so the CLI cannot drive a browser.\n' +
      '  Install it with:  npm i -g agent-browser && agent-browser install\n' +
      '  Or use the extension instead: chrome://extensions → Load unpacked → extension/',
  )
}

const answers = readAnswers()
if (Object.keys(answers).length === 0) die('Your answer vault is empty. Fill it in at /vault first.')

const engine = readFileSync(join(root, 'extension', 'engine.js'), 'utf8')

console.log(`\n  Opening ${parsed.origin}${parsed.pathname}\n`)
run(['--session', SESSION, 'open', target])

const apply = fill ? 'true' : 'false'

const script = `
(function () {
  ${engine}

  var vault = ${JSON.stringify(answers)};
  var engine = window.CPEngine;
  if (!engine) return { error: 'engine did not load' };

  var items = engine.plan(document, vault, { overwrite: false });
  var submitish = Array.prototype.slice.call(document.querySelectorAll('button, input[type=submit], [role=button]'))
    .filter(function (el) { return engine.isSubmitControl(el); })
    .map(function (el) { return (el.textContent || el.value || '').trim().slice(0, 40); })
    .filter(Boolean);

  var plan = engine.serialise(items);
  var result = { plan: plan, submitControls: submitish.slice(0, 6) };

  if (${apply}) {
    result.outcome = engine.apply(items);
    result.after = engine.serialise(engine.plan(document, vault, { overwrite: true }));
  }

  return result;
})()
`

const result = evalInPage(script)
if (result.error) die(result.error)

const plan = result.plan || []
const fillable = plan.filter((entry) => entry.action === 'fill')
const manual = plan.filter((entry) => entry.action === 'manual')
const already = plan.filter((entry) => entry.action === 'skip-filled')

console.log(`  ${plan.length} fields recognised · ${fillable.length} to fill · ${already.length} already filled\n`)

if (plan.length === 0) {
  console.log('  Nothing on this page matched your vault. Either it is not an application form,')
  console.log('  or the labels are unusual. Add an answer in /vault and try again.\n')
}

for (const entry of plan) {
  const mark = entry.action === 'fill' ? 'fill  ' : entry.action === 'manual' ? 'manual' : 'keep  '
  const value = entry.action === 'manual' ? '(yours to write)' : entry.value.slice(0, 48)
  console.log(`  ${mark}  ${(entry.label || entry.key).slice(0, 44).padEnd(44)}  ${value}`)
}

if (result.submitControls?.length) {
  console.log(`\n  Submit controls left alone: ${result.submitControls.join(' · ')}`)
}

if (fill) {
  const outcome = result.outcome || { filled: 0, skipped: 0, refused: 0, diff: [] }
  console.log(`\n  Filled ${outcome.filled} field${outcome.filled === 1 ? '' : 's'}.`)
  for (const entry of outcome.diff || []) {
    console.log(`    · ${entry.label || entry.key}`)
  }
  if (outcome.refused) console.log(`  Refused ${outcome.refused} submit-like control(s).`)
  console.log('\n  Review the tab, then submit it yourself. Nothing was sent anywhere.\n')
} else {
  console.log('\n  Dry run. Nothing was changed. Add --fill to type these values in.\n')
}

if (manual.length) {
  console.log('  Free-text questions are never filled for you:')
  for (const entry of manual) console.log(`    · ${entry.label || entry.key}`)
  console.log('')
}
