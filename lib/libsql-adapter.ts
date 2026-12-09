import { PrismaLibSql } from '@prisma/adapter-libsql'
import { retryingFetch } from './retrying-fetch'

/**
 * This module exists so `lib/db.ts` can load the libSQL adapter with a literal
 * dynamic import. Webpack then emits a real chunk and Vercel's file tracing
 * follows the static import into node_modules. The previous shape — a variable
 * specifier plus `webpackIgnore` — was invisible to tracing, and the deployment
 * failed at runtime with "Cannot find package '@prisma/adapter-libsql'".
 *
 * Keeping it out of `db.ts` means the SQLite path never loads it.
 */
export function createLibsqlAdapter(url: string, authToken?: string) {
  return new PrismaLibSql({ url, authToken, fetch: retryingFetch() })
}
