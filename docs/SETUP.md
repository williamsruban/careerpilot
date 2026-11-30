# Setup

Everything below runs on a laptop with no accounts and no network after the
first `npm install`. There is no hosted service, no API key and no telemetry.

## 1. Prerequisites

| Need | Version | Why |
|---|---|---|
| Node | 22.18+ | `--experimental-strip-types` era features and the `better-sqlite3` prebuild used here |
| npm | 10+ | ships with Node 22 |
| Chrome (or a Chromium-family browser) | recent | only for the extension |
| `agent-browser` | optional | only for the CLI half of autofill |

Check Node:

```bash
node --version   # v22.18.0 or newer
```

## 2. Install

```bash
npm install
```

`better-sqlite3` is a native module. On Windows and macOS the prebuilt binary
is downloaded; on Linux the build needs `python3`, `make` and `g++` if no
prebuild matches. If `npm install` is blocked by an install-script policy, the
one package that genuinely needs to run its script is `better-sqlite3`.

## 3. Configure

```bash
cp .env.example .env
npm run passphrase -- "a long passphrase you will actually remember" --write
```

That command:

1. prints an argon2id hash in the colon-separated form
   (`argon2id:v=19:m=65536,t=3,p=1:<salt>:<hash>`),
2. writes it to `APP_PASSPHRASE_HASH` in `.env`,
3. sets `SESSION_SECRET` to 32 random bytes if it is empty,
4. leaves your other values alone.

The colon form is deliberate. Next loads `.env` through dotenv-expand, which
would try to interpolate the `$argon2id` prefix of a standard PHC string and
corrupt it.

Generate a session secret by hand if you prefer:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

`.env` at a glance:

```ini
DATABASE_URL="file:./prisma/dev.db"   # relative to the project root
DB_DRIVER="sqlite"                    # sqlite | libsql
APP_PASSPHRASE_HASH="argon2id:v=19:..." # from npm run passphrase
SESSION_SECRET="..."                  # 32+ characters
EMBEDDINGS="auto"                     # auto | on | off
```

### Embeddings

`auto` uses the local model when `@huggingface/transformers` is installed and
falls back to deterministic scoring when it is not. `off` never tries. `on`
fails loudly if the model cannot load, which is useful when you want to know
your hybrid scores are real.

The model is ~23 MB and is downloaded once, on first use, to the transformers
cache. If you have no network, set `EMBEDDINGS=off`; everything else works.

### Changing the passphrase later

```bash
npm run passphrase -- "the new passphrase" --write
```

Restart the dev server. Existing sessions stay valid until they expire; sign
out and back in to be sure.

## 4. Database

```bash
npm run db:migrate    # create prisma/dev.db and apply the migration
npm run db:seed       # optional: 12 jobs, 3 searches, 6 applications
```

`db:migrate` is `prisma migrate dev`. For a database that already has the
migration applied (your own copy, or production), use:

```bash
npm run db:deploy     # prisma migrate deploy, no prompts
```

### Start empty instead

Skip `db:seed`. You will land on an empty console; add a role from **Jobs**.
The three saved searches are created by the seed, so if you skip it, add them
from Prisma Studio or re-run the seed later. The seed is idempotent: it clears
the sample rows it owns before inserting.

### Reset

```bash
rm prisma/dev.db
npm run db:migrate && npm run db:seed
```

Or use **Settings → Delete everything** in the app, which empties the tables
but keeps your passphrase.

### Backup

The database is one file:

```bash
cp prisma/dev.db "careerpilot-$(date +%F).db"
```

There is also **Settings → Download JSON**, which exports every table as one
readable file. Embeddings are exported as a byte count because they are
recomputable.

## 5. Run

```bash
npm run dev      # http://localhost:3000
```

Production locally:

```bash
npm run build
npm run start
```

## 6. The extension

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Choose **Load unpacked** and select the `extension/` folder in this repo.
4. Pin the extension so it is one click away.
5. Open the dashboard once, sign in, and fill in **Answer vault**.

On a job application page:

- **Fill this form** reads the visible fields, fills the ones it recognises from
  your vault, and lists what changed. It does not click anything. You review and
  press submit.
- **Save this job** reads the posting you are looking at (schema.org data when
  present, otherwise the heading and description) and adds it to Jobs.

The extension talks to `http://localhost:3000` only. If you run the app on
another port or host, edit `API_BASE` at the top of `extension/popup.js` and add
the origin to `host_permissions` in `extension/manifest.json`.

The daily cap in **Autofill** is enforced by the server, not the popup. The
count is restored on a timer reset at midnight by the event window, not a cron.

## 7. The CLI (optional)

```bash
npm i -g agent-browser
agent-browser install
```

Then:

```bash
npm run assist -- https://boards.greenhouse.io/acme/jobs/123
npm run assist -- https://boards.greenhouse.io/acme/jobs/123 --fill
```

The CLI refuses `--all`, `--batch`, globs and more than one URL. It reads the
answer vault straight out of the SQLite file (read-only), opens the one URL you
gave it in a dedicated browser session, and leaves the filled tab open for you.

When `DB_DRIVER=libsql` the CLI cannot read the vault from a local file and says
so; use the extension in that setup.

## 8. Tests

```bash
npm run typecheck
npm test
npm run test:e2e
npm run verify        # all of the above
```

The e2e suite launches the Chrome already installed via Playwright's `chrome`
channel. If that channel is missing it falls back to Playwright's Chromium:

```bash
npx playwright install chromium
```

## 9. Troubleshooting

**`CareerPilot is not configured`** — `.env` is missing or one of
`DATABASE_URL`, `APP_PASSPHRASE_HASH`, `SESSION_SECRET` is empty. Re-run the
passphrase command.

**`Wrong passphrase` with the hash you just generated** — check that `.env` has
the hash on one line and still starts with `argon2id:`. A stray space or a `$`
prefix means dotenv mangled it.

**`better-sqlite3` fails to load** — the module was built for a different Node
ABI. Run `npm rebuild better-sqlite3`. On Windows, install the Visual C++
Build Tools if no prebuild matches your Node version.

**Port 3000 is taken** — `PORT=3001 npm run dev`, and update `API_BASE` in the
extension.

**Scores look deterministic even though embeddings are installed** — check
**Settings → Matcher**. `unavailable` with a reason means the model failed to
load; `unknown` means it has not been asked yet. Set `EMBEDDINGS=on` to make the
failure loud.

**The extension says the dashboard is unreachable** — the app is not running, or
it is on a different origin than `http://localhost:3000`. Start `npm run dev`
and reload the extension.

**`prisma migrate` says the database is locked** — a second dev server or the
CLI still has the file open. Stop it and retry.

## 10. Where things live

| Path | What |
|---|---|
| `prisma/dev.db` | your database (gitignored) |
| `prisma/schema.prisma` | the data model |
| `prisma/seed.ts` | sample data |
| `lib/match.ts` | the scorer and its reasons |
| `lib/normalize.ts` | families and city aliases |
| `lib/capture.ts` | URL canonicalisation, schema.org parsing, LinkedIn block |
| `extension/engine.js` | the one fill engine, shared by extension and CLI |
| `.env` | secrets (gitignored) |
