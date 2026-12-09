#!/usr/bin/env node
/**
 * Apply prisma/migrations/*.sql to a remote libSQL database (Turso) with a
 * real ledger, so migrations are applied exactly once and checksums are
 * verified on every later run.
 *
 *   DATABASE_URL="libsql://..." TURSO_AUTH_TOKEN="..." npm run db:migrate:remote
 *
 * The Prisma CLI cannot talk to Turso in this project: prisma.config.ts has no
 * driver adapter, so `prisma migrate deploy` is SQLite-only. This is the
 * remote path.
 *
 * The production database already had 20261130151332_init applied by the old
 * no-ledger script. Baseline it once, then apply the rest:
 *
 *   npm run db:migrate:remote -- --baseline=20261130151332_init
 *
 * Commands:
 *   (default)                 apply every pending migration
 *   --status                  show applied / pending / checksum drift
 *   --dry-run                 print the plan without touching the database
 *   --baseline[=NAME]         mark migrations as already applied without running
 *                             them. No NAME means "all migrations".
 *   --allow-file              permit a file: URL (local testing only)
 *   --help                    this text
 *
 * Exit codes: 0 success, 1 configuration/verification/migration failure.
 */
import { createClient } from '@libsql/client'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const LEDGER = '_schema_migrations'

/** Stable checksum: line endings are normalised so a CRLF checkout matches. */
export function checksum(sql) {
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex')
}

/** Migration folders are timestamp-prefixed; sorting by name is chronological. */
export function readMigrations(migrationsDir) {
  const folders = readdirSync(migrationsDir)
    .filter((name) => {
      const path = join(migrationsDir, name)
      return statSync(path).isDirectory() && /^\d{14}_/.test(name)
    })
    .sort()

  return folders.map((name) => {
    const sql = readFileSync(join(migrationsDir, name, 'migration.sql'), 'utf8')
    return { name, sql, checksum: checksum(sql) }
  })
}

export async function ledgerExists(client) {
  const result = await client.execute(
    "select name from sqlite_master where type = 'table' and name = ?",
    [LEDGER],
  )
  return result.rows.length > 0
}

export async function ensureLedger(client) {
  await client.execute(`
    CREATE TABLE IF NOT EXISTS "${LEDGER}" (
      "name" TEXT NOT NULL PRIMARY KEY,
      "checksum" TEXT NOT NULL,
      "applied_at" TEXT NOT NULL,
      "execution_ms" INTEGER NOT NULL DEFAULT 0,
      "baseline" INTEGER NOT NULL DEFAULT 0
    )
  `)

  // Forward-compatible with an older ledger that predates the baseline column.
  const info = await client.execute(`PRAGMA table_info("${LEDGER}")`)
  const columns = new Set(info.rows.map((row) => String(row.name)))
  if (!columns.has('baseline')) {
    await client.execute(`ALTER TABLE "${LEDGER}" ADD COLUMN "baseline" INTEGER NOT NULL DEFAULT 0`)
  }
}

export async function readLedger(client) {
  const result = await client.execute(
    `SELECT "name", "checksum", "applied_at", "baseline" FROM "${LEDGER}" ORDER BY "name"`,
  )
  const rows = new Map()
  for (const row of result.rows) {
    rows.set(String(row.name), {
      checksum: String(row.checksum),
      appliedAt: String(row.applied_at),
      baseline: Number(row.baseline) === 1,
    })
  }
  return rows
}

/**
 * Objects each migration is expected to have created. Baselining is only safe
 * when they already exist; this catches a wrong --baseline before it writes a
 * ledger row that would hide a missing migration.
 */
const BASELINE_MARKERS = {
  '20261130151332_init': {
    tables: ['Profile', 'JobPosting', 'Application', 'ResumeVariant'],
  },
  '20261130193208_saas_billing': {
    tables: ['User', 'Plan', 'Subscription', 'Payment', 'UsageTracking'],
  },
  '20261201011000_tenancy_users': {
    tables: ['User'],
    columns: {
      User: ['passwordHash', 'emailVerifiedAt'],
      JobPosting: ['userId'],
      Application: ['userId'],
    },
  },
}

async function tableExists(client, table) {
  const result = await client.execute(
    "select name from sqlite_master where type = 'table' and name = ?",
    [table],
  )
  return result.rows.length > 0
}

async function columnsOf(client, table) {
  if (!(await tableExists(client, table))) return []
  const result = await client.execute(`PRAGMA table_info("${table}")`)
  return result.rows.map((row) => String(row.name))
}

/** Returns a list of missing objects for the migrations a baseline would mark. */
export async function verifyBaselineMarkers(client, migrations, target) {
  let selected
  if (target === null) {
    selected = migrations
  } else {
    const index = migrations.findIndex((migration) => migration.name === target)
    if (index === -1) {
      throw new Error(
        `Unknown baseline migration "${target}". Known: ${migrations.map((m) => m.name).join(', ')}`,
      )
    }
    selected = migrations.slice(0, index + 1)
  }

  const problems = []
  for (const migration of selected) {
    const required = BASELINE_MARKERS[migration.name]
    if (!required) continue

    for (const table of required.tables ?? []) {
      if (!(await tableExists(client, table))) {
        problems.push(`${migration.name}: expected table "${table}" is missing`)
      }
    }

    for (const [table, columns] of Object.entries(required.columns ?? {})) {
      const present = new Set(await columnsOf(client, table))
      for (const column of columns) {
        if (!present.has(column)) problems.push(`${migration.name}: expected column "${table}.${column}" is missing`)
      }
    }
  }

  return problems
}

/** A ledger row whose SQL has changed since it was applied is a hard error. */
export function verifyChecksums(migrations, applied) {
  const problems = []
  for (const migration of migrations) {
    const row = applied.get(migration.name)
    if (row && row.checksum !== migration.checksum) {
      problems.push({
        name: migration.name,
        recorded: row.checksum,
        current: migration.checksum,
      })
    }
  }
  return problems
}

export async function applyPending(client, migrations, applied, options = {}) {
  const { dryRun = false, logger = console.log } = options
  const pending = migrations.filter((migration) => !applied.has(migration.name))

  if (pending.length === 0) {
    logger('Nothing to apply. The database is up to date.')
    return []
  }

  const appliedNow = []
  for (const migration of pending) {
    if (dryRun) {
      logger(`  would apply ${migration.name}`)
      continue
    }

    const started = Date.now()
    logger(`  applying ${migration.name}…`)
    await client.executeMultiple(migration.sql)
    const elapsed = Date.now() - started

    await client.execute(
      `INSERT INTO "${LEDGER}" ("name", "checksum", "applied_at", "execution_ms", "baseline")
       VALUES (?, ?, ?, ?, 0)
       ON CONFLICT("name") DO UPDATE SET
         "checksum" = excluded."checksum",
         "applied_at" = excluded."applied_at",
         "execution_ms" = excluded."execution_ms",
         "baseline" = 0`,
      [migration.name, migration.checksum, new Date().toISOString(), elapsed],
    )

    logger(`  applied ${migration.name} (${elapsed}ms)`)
    appliedNow.push(migration.name)
  }

  return appliedNow
}

/**
 * Mark migrations as applied without running their SQL. `target` is a folder
 * name, or null for "all". Used once to adopt a database created by the old
 * no-ledger script.
 */
export async function baselineMigrations(client, migrations, applied, target, options = {}) {
  const { dryRun = false, logger = console.log } = options

  let selected
  if (target === null) {
    selected = migrations
  } else {
    const index = migrations.findIndex((migration) => migration.name === target)
    if (index === -1) {
      throw new Error(`Unknown baseline migration "${target}". Known: ${migrations.map((m) => m.name).join(', ')}`)
    }
    selected = migrations.slice(0, index + 1)
  }

  const marked = []
  for (const migration of selected) {
    if (applied.has(migration.name)) continue
    if (dryRun) {
      logger(`  would baseline ${migration.name}`)
      marked.push(migration.name)
      continue
    }

    await client.execute(
      `INSERT INTO "${LEDGER}" ("name", "checksum", "applied_at", "execution_ms", "baseline")
       VALUES (?, ?, ?, 0, 1)
       ON CONFLICT("name") DO NOTHING`,
      [migration.name, migration.checksum, new Date().toISOString()],
    )
    logger(`  baselined ${migration.name}`)
    marked.push(migration.name)
  }

  if (marked.length === 0) logger('Nothing to baseline.')
  return marked
}

export function printStatus(migrations, applied, logger = console.log) {
  let pending = 0
  for (const migration of migrations) {
    const row = applied.get(migration.name)
    if (!row) {
      pending += 1
      logger(`  pending   ${migration.name}`)
      continue
    }
    const drift = row.checksum !== migration.checksum ? '  <-- CHECKSUM DRIFT' : ''
    const kind = row.baseline ? 'baselined' : 'applied  '
    logger(`  ${kind} ${migration.name}  ${row.appliedAt}${drift}`)
  }
  logger(`\n${migrations.length - pending} applied, ${pending} pending.`)
  return pending
}

export function printHelp(logger = console.log) {
  logger(
    [
      'Apply Prisma migrations to a remote libSQL/Turso database with a ledger.',
      '',
      '  DATABASE_URL="libsql://..." TURSO_AUTH_TOKEN="..." npm run db:migrate:remote',
      '',
      'Options:',
      '  --status                 show applied / pending / checksum drift',
      '  --dry-run                print the plan without touching the database',
      '  --adopt                  attach a ledger to a pre-ledger database,',
      '                           baselining the migrations it already has',
      '  --baseline[=NAME]        mark migrations as already applied; no NAME means all',
      '  --allow-file             permit a file: URL (local testing only)',
      '  --help                   this text',
      '',
      'First run against the existing production database:',
      '  npm run db:migrate:remote -- --baseline=20261130151332_init',
    ].join('\n'),
  )
}

function parseArgs(argv) {
  const options = {
    dryRun: false,
    allowFile: false,
    baseline: undefined,
    adopt: false,
    status: false,
    help: false,
  }

  for (const arg of argv) {
    if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--allow-file') options.allowFile = true
    else if (arg === '--adopt') options.adopt = true
    else if (arg === '--status') options.status = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--baseline') options.baseline = null
    else if (arg.startsWith('--baseline=')) {
      const value = arg.slice('--baseline='.length).trim()
      options.baseline = value || null
    } else throw new Error(`Unknown argument: ${arg}`)
  }

  return options
}

/** Detect an already-populated database that predates the ledger. */
async function hasApplicationTables(client) {
  const result = await client.execute(
    "select name from sqlite_master where type = 'table' and name in ('JobPosting', 'User', 'Profile')",
  )
  return result.rows.length > 0
}

/**
 * The longest prefix of migrations the database already reflects. Only
 * migrations with declared markers are considered: guessing past the last one
 * could hide a missing migration behind a baseline row.
 */
async function detectBaselineName(client, migrations) {
  let last = null
  for (const migration of migrations) {
    if (!BASELINE_MARKERS[migration.name]) break
    const problems = await verifyBaselineMarkers(client, migrations, migration.name)
    if (problems.length > 0) break
    last = migration.name
  }
  return last
}

export async function run(input = {}) {
  const {
    argv = process.argv.slice(2),
    env = process.env,
    migrationsDir = fileURLToPath(new URL('../prisma/migrations/', import.meta.url)),
    logger = console.log,
    errorLogger = console.error,
  } = input

  let options
  try {
    options = parseArgs(argv)
  } catch (error) {
    errorLogger(error.message)
    return 1
  }

  if (options.help) {
    printHelp(logger)
    return 0
  }

  const url = env.DATABASE_URL ?? ''
  const isRemote = /^(libsql|https|http):\/\//.test(url)
  const isFile = url.startsWith('file:')

  if (!isRemote && !(isFile && options.allowFile)) {
    errorLogger(
      [
        'Refusing to run.',
        '',
        'Set DATABASE_URL to your Turso URL, e.g.',
        '  DATABASE_URL="libsql://careerpilot-<org>.turso.io" TURSO_AUTH_TOKEN="..." npm run db:migrate:remote',
        '',
        isFile
          ? 'A file: URL needs --allow-file. That flag exists for tests only.'
          : 'A file: URL is intentionally not accepted here; use `npm run db:deploy` for local SQLite.',
      ].join('\n'),
    )
    return 1
  }

  let migrations
  try {
    migrations = readMigrations(migrationsDir)
  } catch (error) {
    errorLogger(`Could not read migrations from ${migrationsDir}: ${error.message}`)
    return 1
  }

  if (migrations.length === 0) {
    errorLogger(`No migrations found in ${migrationsDir}`)
    return 1
  }

  const client = createClient({ url, authToken: env.TURSO_AUTH_TOKEN })

  try {
    const exists = await ledgerExists(client)
    const applied = exists ? await readLedger(client) : new Map()

    // `--adopt` recognises the prefix of migrations a pre-ledger database
    // already has. The production build uses it on the existing database.
    if (!exists && options.adopt && (await hasApplicationTables(client))) {
      const detected = await detectBaselineName(client, migrations)
      if (!detected) {
        errorLogger(
          'This database has CareerPilot tables, but none of the known baseline markers matched. Refusing to guess.',
        )
        return 1
      }
      options.baseline = detected
      logger(`Adopting this database as if ${detected} had already been applied.`)
    }

    // A populated database without a ledger must be adopted deliberately.
    if (!exists && !options.dryRun && !options.status) {
      if ((await hasApplicationTables(client)) && options.baseline === undefined) {
        errorLogger(
          [
            'This database already has CareerPilot tables but no migration ledger.',
            'Refusing to replay every migration over live data.',
            '',
            'Adopt it once by baselining the migration it already has, e.g.:',
            '  npm run db:migrate:remote -- --baseline=20261130151332_init',
            '',
            'That marks init as applied and then applies the later migrations.',
          ].join('\n'),
        )
        return 1
      }
    }

    const checksumProblems = verifyChecksums(migrations, applied)

    if (options.status) {
      logger(`Database: ${isRemote ? new URL(url).host : url}`)
      logger(exists ? '' : 'No ledger yet; every migration is pending.\n')
      printStatus(migrations, applied, logger)
      if (checksumProblems.length > 0) {
        errorLogger('\nChecksum mismatch: the SQL for an applied migration has changed.')
        for (const problem of checksumProblems) {
          errorLogger(`  ${problem.name}\n    recorded ${problem.recorded}\n    current  ${problem.current}`)
        }
        return 1
      }
      return 0
    }

    if (checksumProblems.length > 0) {
      errorLogger('Checksum mismatch: the SQL for an applied migration has changed.')
      for (const problem of checksumProblems) {
        errorLogger(`  ${problem.name}\n    recorded ${problem.recorded}\n    current  ${problem.current}`)
      }
      errorLogger('\nRefusing to continue. Restore the original migration or repair the ledger by hand.')
      return 1
    }

    if (options.baseline !== undefined) {
      const markerProblems = await verifyBaselineMarkers(client, migrations, options.baseline)
      if (markerProblems.length > 0) {
        errorLogger('Refusing to baseline: the database does not contain these migrations.')
        for (const problem of markerProblems) errorLogger(`  ${problem}`)
        errorLogger(
          '\nBaseline only adopts migrations that are already applied. Use it on the existing' +
            ' production database, not on a fresh one.',
        )
        return 1
      }

      if (!options.dryRun) await ensureLedger(client)
      logger(options.dryRun ? 'Baseline plan:' : 'Baselining:')
      await baselineMigrations(client, migrations, applied, options.baseline, {
        dryRun: options.dryRun,
        logger,
      })
      // The apply step below reads this map, in dry-run too.
      for (const migration of migrations) {
        if (options.baseline === null || migration.name <= options.baseline) {
          applied.set(migration.name, { checksum: migration.checksum, appliedAt: '', baseline: true })
        }
      }
    }

    if (options.dryRun) {
      logger('\nApply plan:')
      await applyPending(client, migrations, applied, { dryRun: true, logger })
      return 0
    }

    await ensureLedger(client)
    logger(`Database: ${isRemote ? new URL(url).host : url}`)
    const appliedNow = await applyPending(client, migrations, applied, { logger })

    const finalApplied = await readLedger(client)
    const remaining = migrations.filter((migration) => !finalApplied.has(migration.name))
    logger(
      `\nDone. ${appliedNow.length} applied now, ${finalApplied.size}/${migrations.length} recorded, ${remaining.length} pending.`,
    )
    if (remaining.length > 0) logger(`Pending: ${remaining.map((m) => m.name).join(', ')}`)
    return 0
  } catch (error) {
    errorLogger(`\nFailed: ${error instanceof Error ? error.message : String(error)}`)
    errorLogger(
      [
        '',
        'The ledger only records a migration after its SQL succeeds. If it failed',
        'partway, the database may be partially changed; inspect it before retrying.',
        'If the migration actually completed but the ledger insert did not, mark it',
        'with --baseline (carefully) rather than re-running it.',
      ].join('\n'),
    )
    return 1
  } finally {
    client.close()
  }
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isMain) {
  const code = await run()
  process.exit(code)
}
