#!/usr/bin/env node
/**
 * Deprecated. The old script replayed every migration with no ledger, so a
 * retry failed on tables that already existed and a production database could
 * never be adopted safely.
 *
 * Use scripts/migrate-remote.mjs instead:
 *
 *   npm run db:migrate:remote
 *   npm run db:migrate:remote -- --baseline=20261130151332_init
 *   npm run db:migrate:remote -- --status
 *
 * This stub stays so an old copy/pasted command fails loudly instead of
 * re-running DDL over live data.
 */
console.error(
  [
    'scripts/apply-schema.mjs is retired. It had no migration ledger.',
    '',
    'Use instead:',
    '  npm run db:migrate:remote -- --status',
    '  npm run db:migrate:remote -- --baseline=20261130151332_init',
    '  npm run db:migrate:remote',
    '',
    'See docs/SAAS.md and docs/DEPLOY.md.',
  ].join('\n'),
)
process.exit(1)
