#!/usr/bin/env node
/**
 * Export a remote libSQL/Turso database to a local JSON file before a
 * migration that rebuilds tables.
 *
 *   DATABASE_URL="libsql://..." TURSO_AUTH_TOKEN="..." npm run db:backup:remote
 *   npm run db:backup:remote -- --out=backups/before-m8.json
 *   npm run db:backup:remote -- --allow-file --out=%TEMP%/dev-backup.json
 *
 * The output is plain JSON per table, so it is readable without a restore tool.
 * It contains customer data: keep it out of git (backups/ is ignored) and
 * delete it once the migration is verified.
 *
 * This is a logical backup, not a restorable database file. Rows are exported
 * with their real SQLite types (INTEGER, REAL, TEXT, BLOB as base64) and NULL.
 *
 * Exit codes: 0 success, 1 configuration/connection failure.
 */
import { createClient } from '@libsql/client'
import { config } from 'dotenv'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

config({ path: '.env', quiet: true })

const args = process.argv.slice(2)
const allowFile = args.includes('--allow-file')
const outArg = args.find((arg) => arg.startsWith('--out='))
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const outPath = resolve(outArg ? outArg.slice('--out='.length) : `backups/turso-${stamp}.json`)

const url = (process.env.DATABASE_URL ?? '').trim()
const authToken = (process.env.TURSO_AUTH_TOKEN ?? '').trim()

if (!url) {
  console.error('DATABASE_URL is not set.')
  process.exit(1)
}
if (!url.startsWith('libsql://') && !(allowFile && url.startsWith('file:'))) {
  console.error('Refusing to back up a non-libsql URL. Pass --allow-file for local testing.')
  process.exit(1)
}
if (url.startsWith('libsql://') && !authToken) {
  console.error('TURSO_AUTH_TOKEN is required for a libsql:// URL.')
  process.exit(1)
}

/** Never print the token; the host is enough to confirm the target. */
function describe(value) {
  if (value.startsWith('file:')) return 'local SQLite file'
  try {
    return new URL(value).host
  } catch {
    return 'unknown host'
  }
}

function encode(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'bigint') return { $bigint: value.toString() }
  if (value instanceof Uint8Array) return { $blob: Buffer.from(value).toString('base64') }
  if (typeof value === 'number' && !Number.isFinite(value)) return { $number: String(value) }
  return value
}

const client = createClient({ url, authToken: authToken || undefined })

try {
  const schema = await client.execute(
    `SELECT name, type FROM sqlite_master
      WHERE type IN ('table', 'view')
        AND name NOT LIKE 'sqlite_%'
        AND name NOT LIKE '_prisma%'
      ORDER BY name`,
  )

  const exportData = {
    exportedAt: new Date().toISOString(),
    source: describe(url),
    tables: {},
    views: {},
  }

  let rows = 0
  for (const entry of schema.rows) {
    const name = String(entry.name)
    const { rows: data } = await client.execute(`SELECT * FROM "${name.replace(/"/g, '""')}"`)
    const encoded = data.map((row) => {
      const copy = {}
      for (const [key, value] of Object.entries(row)) copy[key] = encode(value)
      return copy
    })
    if (entry.type === 'view') exportData.views[name] = encoded
    else exportData.tables[name] = encoded
    rows += encoded.length
    console.log(`  ${String(encoded.length).padStart(6)}  ${name}`)
  }

  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, JSON.stringify(exportData, null, 2))

  const tableCount = Object.keys(exportData.tables).length
  console.log(`\nExported ${rows} row(s) from ${tableCount} table(s) of ${describe(url)}.`)
  console.log(`Written to ${outPath}`)
  console.log('This file contains customer data. Keep it private and delete it after verifying the migration.')
} catch (error) {
  console.error(`Backup failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
} finally {
  client.close()
}
