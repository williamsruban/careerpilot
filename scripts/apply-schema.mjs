#!/usr/bin/env node
/**
 * Apply prisma/migrations/*.sql to a remote libSQL database (Turso).
 *
 * The Prisma CLI cannot talk to Turso in this project: prisma.config.ts has no
 * driver adapter, so `prisma migrate deploy` is SQLite-only. This script is the
 * remote path, and it needs nothing beyond the dependencies already installed —
 * no Turso CLI, no WSL.
 *
 *   DATABASE_URL="libsql://..." TURSO_AUTH_TOKEN="..." npm run db:schema:remote
 *
 * It applies every migration in order and prints the tables it can see. It does
 * not write Prisma's `_prisma_migrations` ledger, so future migrations are
 * applied by running this again after adding the new folder — nothing will be
 * skipped or replayed by Prisma itself.
 */
import { createClient } from '@libsql/client'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const url = process.env.DATABASE_URL ?? ''
const authToken = process.env.TURSO_AUTH_TOKEN

if (!/^(libsql|https|http):\/\//.test(url)) {
  console.error(
    [
      'Refusing to run.',
      '',
      'Set DATABASE_URL to your Turso URL, e.g.',
      '  DATABASE_URL="libsql://careerpilot-<org>.turso.io" TURSO_AUTH_TOKEN="..." npm run db:schema:remote',
      '',
      'A file: URL is intentionally not accepted here — use `npm run db:deploy`',
      'for the local SQLite database instead.',
    ].join('\n'),
  )
  process.exit(1)
}

const migrationsDir = fileURLToPath(new URL('../prisma/migrations/', import.meta.url))

const folders = readdirSync(migrationsDir)
  .filter((name) => {
    const path = join(migrationsDir, name)
    return statSync(path).isDirectory() && /^\d{14}_/.test(name)
  })
  .sort()

if (folders.length === 0) {
  console.error(`No migrations found in ${migrationsDir}`)
  process.exit(1)
}

const client = createClient({ url, authToken })

console.log(`Applying ${folders.length} migration(s) to ${new URL(url).host}`)

try {
  for (const folder of folders) {
    const sql = readFileSync(join(migrationsDir, folder, 'migration.sql'), 'utf8')
    await client.executeMultiple(sql)
    console.log(`  applied ${folder}`)
  }

  const tables = await client.execute(
    "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name",
  )
  console.log(`\nTables: ${tables.rows.map((row) => row.name).join(', ')}`)
  console.log('\nDone. Next: set DB_DRIVER=libsql in the app environment and sign in.')
} catch (error) {
  console.error(`\nFailed: ${error instanceof Error ? error.message : String(error)}`)
  console.error('\nNothing was rolled back. If it failed partway, some tables now')
  console.error('exist; inspect them in the Turso console and either drop them and')
  console.error('re-run, or finish the remaining statements by hand. The migration')
  console.error('uses CREATE TABLE/INDEX without IF NOT EXISTS, so a blind retry will')
  console.error('fail on the tables that were already created.')
  process.exit(1)
} finally {
  client.close()
}
