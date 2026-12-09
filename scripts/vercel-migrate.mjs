#!/usr/bin/env node
/**
 * Applies pending migrations during a Vercel build.
 *
 * The production database URL and Turso token are stored as sensitive
 * environment variables: Vercel will not show them to a person or the CLI, so
 * the build step is the one place they can be used. Local builds have a file:
 * URL and skip this step.
 *
 * `--adopt` attaches a ledger to the database that predates this script the
 * first time it runs. Later builds simply apply whatever is pending.
 */
const url = process.env.DATABASE_URL ?? ''

if (!/^libsql:\/\//.test(url)) {
  console.log('[migrate] Skipping remote migrations: DATABASE_URL is not a Turso URL.')
  process.exit(0)
}

const { run } = await import('./migrate-remote.mjs')
const code = await run({ argv: ['--adopt'] })
process.exit(code)
