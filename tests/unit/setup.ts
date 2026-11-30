/**
 * Vitest setup: give the pure modules the environment variables they expect.
 * The real .env is loaded when present so a developer's passphrase is not
 * overwritten; otherwise placeholder values keep the tests self-contained.
 */
import { config } from 'dotenv'

config({ path: '.env', quiet: true })

process.env.DATABASE_URL ||= 'file:./prisma/dev.db'
process.env.DB_DRIVER ||= 'sqlite'
process.env.SESSION_SECRET ||= 'test-session-secret-that-is-long-enough'
process.env.EMBEDDINGS ||= 'off'
// A valid argon2id string is not needed unless a test verifies a passphrase;
// the auth test replaces this hash itself.
process.env.APP_PASSPHRASE_HASH ||=
  'argon2id:v=19:m=65536,t=3,p=1:AAAAAAAAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
