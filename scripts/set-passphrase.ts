/**
 * Generates an argon2id hash for the single passphrase, and can write it
 * straight into .env.
 *
 *   npm run passphrase -- "a long passphrase"            # print the hash
 *   npm run passphrase -- "a long passphrase" --write    # update .env in place
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { hashPassphrase } from '../lib/auth'

const args = process.argv.slice(2)
const write = args.includes('--write')
const passphrase = args.find((a) => !a.startsWith('--'))

if (!passphrase) {
  console.error('Usage: npm run passphrase -- "your passphrase" [--write]')
  process.exit(1)
}

if (passphrase.length < 12) {
  console.error('Use at least 12 characters. This is the only way into your data.')
  process.exit(1)
}

const hash = hashPassphrase(passphrase)
console.log(hash)

if (!write) process.exit(0)

const envPath = new URL('../.env', import.meta.url)
const examplePath = new URL('../.env.example', import.meta.url)
let env = existsSync(envPath) ? readFileSync(envPath, 'utf8') : readFileSync(examplePath, 'utf8')

const setKey = (source: string, key: string, value: string): string => {
  const line = `${key}="${value}"`
  const pattern = new RegExp(`^${key}=.*$`, 'm')
  return pattern.test(source) ? source.replace(pattern, line) : `${source.trimEnd()}\n${line}\n`
}

env = setKey(env, 'APP_PASSPHRASE_HASH', hash)
if (/^SESSION_SECRET=""?$/m.test(env) || /^SESSION_SECRET=$/m.test(env)) {
  env = setKey(env, 'SESSION_SECRET', randomBytes(32).toString('base64url'))
}
if (!/^DATABASE_URL=.+/m.test(env)) {
  env = setKey(env, 'DATABASE_URL', 'file:./prisma/dev.db')
}

writeFileSync(envPath, env)
console.log('Wrote .env — APP_PASSPHRASE_HASH updated, SESSION_SECRET set if it was empty.')
