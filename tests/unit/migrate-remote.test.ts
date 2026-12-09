import { afterEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = process.cwd()
const script = join(root, 'scripts', 'migrate-remote.mjs')
const initSql = readFileSync(
  join(root, 'prisma', 'migrations', '20261130151332_init', 'migration.sql'),
  'utf8',
)

const databases: string[] = []

function newDatabase() {
  const name = `.migrate-test-${randomUUID()}.db`
  databases.push(name)
  return name
}

function run(args: string[], database: string) {
  const url = `file:./prisma/${database}`
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    env: {
      ...process.env,
      DATABASE_URL: url,
      TURSO_AUTH_TOKEN: '',
    },
    encoding: 'utf8',
  })
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  }
}

function withDb<T>(database: string, fn: (db: Database.Database) => T): T {
  const db = new Database(join(root, 'prisma', database))
  try {
    return fn(db)
  } finally {
    db.close()
  }
}

interface LedgerRow {
  name: string
  baseline: number
}

function ledgerRows(database: string): LedgerRow[] | null {
  return withDb(database, (db) => {
    const exists = db
      .prepare("select name from sqlite_master where type = 'table' and name = '_schema_migrations'")
      .get()
    if (!exists) return null
    return db.prepare('select name, baseline from _schema_migrations order by name').all() as LedgerRow[]
  })
}

function jobPostingColumns(database: string): string[] {
  return withDb(database, (db) => {
    const rows = db.prepare('pragma table_info(JobPosting)').all() as { name: string }[]
    return rows.map((row) => row.name)
  })
}

function sleep(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

afterEach(() => {
  for (const name of databases.splice(0)) {
    for (const suffix of ['', '-wal', '-shm']) {
      const path = join(root, 'prisma', name + suffix)
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          rmSync(path, { force: true })
          break
        } catch {
          sleep(40)
        }
      }
    }
  }
})

describe('remote migration ledger', () => {
  it('applies every migration once and records the ledger', () => {
    const database = newDatabase()

    const first = run(['--allow-file'], database)
    expect(first.status, first.stderr).toBe(0)
    expect(first.stdout).toContain('9 applied now')

    const rows = ledgerRows(database)
    expect(rows).toHaveLength(9)
    expect(rows?.every((row) => row.baseline === 0)).toBe(true)
    expect(jobPostingColumns(database)).toContain('userId')

    const second = run(['--allow-file'], database)
    expect(second.status, second.stderr).toBe(0)
    expect(second.stdout).toContain('Nothing to apply')
    expect(ledgerRows(database)).toHaveLength(9)
  })

  it('does not create a ledger during a dry run', () => {
    const database = newDatabase()

    const result = run(['--allow-file', '--dry-run'], database)
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('would apply 20261130151332_init')
    expect(ledgerRows(database)).toBeNull()
  })

  it('adopts an init-only database with a baseline, then applies the rest', () => {
    const database = newDatabase()

    withDb(database, (db) => db.exec(initSql))

    const result = run(['--allow-file', '--baseline=20261130151332_init'], database)
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('baselined 20261130151332_init')

    expect(ledgerRows(database)).toEqual([
      { name: '20261130151332_init', baseline: 1 },
      { name: '20261130193208_saas_billing', baseline: 0 },
      { name: '20261201011000_tenancy_users', baseline: 0 },
      { name: '20261201030000_auth_hardening', baseline: 0 },
      { name: '20261202090000_resume_interview_alerts', baseline: 0 },
      { name: '20261202124609_admin_audit', baseline: 0 },
      { name: '20261207085640_billing_checkout', baseline: 0 },
      { name: '20261207090714_extension_tokens', baseline: 0 },
      { name: '20261208174156_phase2_platform', baseline: 0 },
    ])
    expect(jobPostingColumns(database)).toContain('userId')
  })

  it('adopts a pre-ledger database automatically with --adopt', () => {
    const database = newDatabase()

    withDb(database, (db) => db.exec(initSql))

    const result = run(['--allow-file', '--adopt'], database)
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('Adopting this database')
    expect(result.stdout).toContain('baselined 20261130151332_init')

    const rows = ledgerRows(database) ?? []
    expect(rows.filter((row) => row.baseline === 1).map((row) => row.name)).toEqual([
      '20261130151332_init',
    ])
    expect(rows.filter((row) => row.baseline === 0)).toHaveLength(8)
    expect(jobPostingColumns(database)).toContain('userId')
  })

  it('refuses to baseline a fresh database', () => {
    const database = newDatabase()

    const result = run(['--allow-file', '--baseline=20261130151332_init'], database)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Refusing to baseline')
    expect(ledgerRows(database)).toBeNull()
  })

  it('refuses a populated database that has no ledger', () => {
    const database = newDatabase()

    withDb(database, (db) => db.exec('create table JobPosting (id text primary key)'))

    const result = run(['--allow-file'], database)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('already has CareerPilot tables')
  })

  it('detects checksum drift and refuses to continue', () => {
    const database = newDatabase()
    expect(run(['--allow-file'], database).status).toBe(0)

    withDb(database, (db) => {
      db.prepare("update _schema_migrations set checksum = 'deadbeef' where name = ?").run(
        '20261130193208_saas_billing',
      )
    })

    const status = run(['--allow-file', '--status'], database)
    expect(status.status).toBe(1)
    expect(status.stdout).toContain('CHECKSUM DRIFT')

    const apply = run(['--allow-file'], database)
    expect(apply.status).toBe(1)
    expect(apply.stderr).toContain('Checksum mismatch')
  })

  it('rejects a file URL without --allow-file', () => {
    const database = newDatabase()
    const result = run(['--status'], database)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('needs --allow-file')
  })
})
