import { PrismaClient } from '@/generated/client'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { getEnv } from './env'

/**
 * The one place that knows which driver adapter is in use.
 *
 * - `sqlite`  : better-sqlite3, a local file. Dev, the Docker image, the VM.
 * - `libsql`  : Turso over libSQL. Vercel. Imported lazily; see docs/DEPLOY.md.
 *
 * The schema is identical for both. Nothing above this module may import an
 * adapter directly.
 */
type AnyClient = PrismaClient

const globalForPrisma = globalThis as unknown as { __careerpilot?: AnyClient }

function sqliteAdapter(url: string) {
  return new PrismaBetterSqlite3({ url })
}

async function libsqlAdapter(url: string) {
  // Literal specifier: webpack emits a chunk and file tracing follows the
  // static import inside `libsql-adapter.ts` into node_modules.
  const { createLibsqlAdapter } = await import('./libsql-adapter')
  return createLibsqlAdapter(url, process.env.TURSO_AUTH_TOKEN)
}

async function build(): Promise<AnyClient> {
  const env = getEnv()
  const adapter =
    env.DB_DRIVER === 'libsql'
      ? await libsqlAdapter(env.DATABASE_URL)
      : sqliteAdapter(env.DATABASE_URL)

  return new PrismaClient({ adapter } as never)
}

let pending: Promise<AnyClient> | null = null

/** Cached per process. Safe to call from every request handler. */
export async function getPrisma(): Promise<AnyClient> {
  if (globalForPrisma.__careerpilot) return globalForPrisma.__careerpilot
  if (!pending) pending = build()
  const client = await pending
  globalForPrisma.__careerpilot = client
  return client
}
