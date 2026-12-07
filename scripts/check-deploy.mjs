/**
 * Deployment preflight.
 *
 *   npm run deploy:check
 *
 * Prints SET / MISSING / WARN for every production variable without revealing
 * any value, then exits 1 if something required is absent. It checks shape, not
 * reachability: the Turso URL and Razorpay keys are verified by the first real
 * request, because a preflight must never make a paid API call.
 *
 * Flags:
 *   --allow-local   accept the local SQLite DATABASE_URL (development sanity check)
 *   --no-email      email is not configured yet (reset links fall back to console)
 *   --no-billing    billing is not configured yet (pricing page renders, checkout 503)
 */
import { config } from 'dotenv'

config({ path: '.env', quiet: true })

const args = new Set(process.argv.slice(2))
const allowLocal = args.has('--allow-local')
const allowNoEmail = args.has('--no-email')
const allowNoBilling = args.has('--no-billing')

const env = process.env
const results = []

function add(level, name, message) {
  results.push({ level, name, message })
}

function required(name, validate, hint) {
  const value = (env[name] ?? '').trim()
  if (!value) {
    add('error', name, `missing — ${hint}`)
    return ''
  }
  const problem = validate?.(value)
  if (problem) {
    add('error', name, problem)
    return value
  }
  add('ok', name, 'set')
  return value
}

function optional(name, validate, hint) {
  const value = (env[name] ?? '').trim()
  if (!value) {
    add('warn', name, `not set — ${hint}`)
    return ''
  }
  const problem = validate?.(value)
  if (problem) {
    add('warn', name, problem)
    return value
  }
  add('ok', name, 'set')
  return value
}

// --- Core ----------------------------------------------------------------
const databaseUrl = required(
  'DATABASE_URL',
  (value) =>
    !allowLocal && !value.startsWith('libsql://')
      ? 'must start with libsql:// in production (use --allow-local for SQLite)'
      : null,
  'copy the libsql:// URL from Turso',
)

required(
  'DB_DRIVER',
  (value) => (allowLocal ? null : value === 'libsql' ? null : 'must be "libsql" on Vercel'),
  'set to "libsql"',
)

if (!allowLocal) {
  required('TURSO_AUTH_TOKEN', null, 'create a database token in Turso')
}

required(
  'SESSION_SECRET',
  (value) => (value.length < 32 ? 'must be at least 32 characters' : null),
  'generate 32+ random bytes',
)

required(
  'APP_PASSPHRASE_HASH',
  (value) => (value.startsWith('argon2id:') ? null : 'must be an argon2id PHC string'),
  'run npm run passphrase -- "..." --write',
)

if (!allowLocal) {
  required(
    'APP_URL',
    (value) => {
      try {
        return new URL(value).protocol === 'https:' ? null : 'must be an https URL'
      } catch {
        return 'must be a full URL'
      }
    },
    'the deployed origin used in email links',
  )

  required(
    'CRON_SECRET',
    (value) => (value.length < 16 ? 'must be at least 16 characters' : null),
    'a random value Vercel Cron sends as a bearer token',
  )
} else {
  optional('APP_URL', null, 'local mode infers the origin from the request')
  optional('CRON_SECRET', null, 'development allows the cron endpoint without a secret')
}

optional(
  'EMBEDDINGS',
  (value) => (value === 'off' ? null : 'set to "off" on serverless to avoid a model download'),
  'defaults to auto; use off on Vercel',
)

// --- Email ---------------------------------------------------------------
if (!allowNoEmail) {
  required('RESEND_API_KEY', null, 'create a key in Resend')
  required(
    'MAIL_FROM',
    (value) => (/@/.test(value) ? null : 'must contain a sender address'),
    'a verified sender, e.g. CareerPilot <hello@yourdomain>',
  )
  optional(
    'REQUIRE_EMAIL_VERIFICATION',
    (value) =>
      value === 'true' || value === 'false' ? null : 'must be "true" or "false"',
    'defaults to false',
  )
} else {
  optional('RESEND_API_KEY', null, 'email disabled by --no-email')
}

// --- Billing -------------------------------------------------------------
if (!allowNoBilling) {
  const keyId = required(
    'RAZORPAY_KEY_ID',
    (value) => (value.startsWith('rzp_test_') ? null : 'only rzp_test_ keys are accepted'),
    'Razorpay Test Mode key id',
  )
  if (keyId && !keyId.startsWith('rzp_test_')) {
    add('warn', 'RAZORPAY_KEY_ID', 'live keys are refused by the app until go-live')
  }
  required('RAZORPAY_KEY_SECRET', null, 'Razorpay Test Mode key secret (server-only)')
  required(
    'RAZORPAY_WEBHOOK_SECRET',
    null,
    'the secret you set on the Razorpay webhook',
  )
} else {
  optional('RAZORPAY_KEY_ID', null, 'billing disabled by --no-billing')
}

// --- Report --------------------------------------------------------------
const icon = { ok: 'OK  ', warn: 'WARN', error: 'MISS' }
for (const entry of results) {
  console.log(`${icon[entry.level]}  ${entry.name.padEnd(30)} ${entry.message}`)
}

const errors = results.filter((entry) => entry.level === 'error')
const warnings = results.filter((entry) => entry.level === 'warn')
console.log(
  `\n${results.length - errors.length - warnings.length} set, ${warnings.length} warning(s), ${errors.length} missing`,
)

if (databaseUrl && !databaseUrl.startsWith('libsql://') && !allowLocal) {
  console.log('\nThis preflight expects the Vercel + Turso path. Use --allow-local to check a local .env.')
}

if (errors.length) {
  console.log('\nNot ready to deploy. Fill the missing values in Vercel → Settings → Environment Variables.')
  process.exitCode = 1
} else {
  console.log('\nEnvironment shape looks ready. Next: npm run db:migrate:remote -- --status')
}
