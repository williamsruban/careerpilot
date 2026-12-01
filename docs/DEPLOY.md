# Deploy

Two supported paths, both on free tiers. Pick one.

| | Oracle Always Free VM | Vercel + Turso |
|---|---|---|
| Database | SQLite file on a volume | libSQL (Turso) |
| Cost | ₹0 on the Always Free allowance | ₹0 on both free tiers |
| Ops | You patch the box | Vercel does |
| Sleeps | No | Serverless cold starts |
| Extension/CLI | Both work | Extension only against a public URL |

The app is the same build in both cases; only `DB_DRIVER` and `DATABASE_URL`
change, and `lib/db.ts` is the single switch.

---

## Oracle Always Free VM

An Ampere A1 (ARM) or AMD micro instance with Ubuntu 24.04 is more than enough:
the app is one Node process and a SQLite file.

### 1. Create the instance

In the Oracle console: **Compute → Instances → Create**. Pick an Always Free
eligible shape, Ubuntu 24.04, and download the SSH key. Note the public IP.

Open ports **80** and **443** in the instance's VCN security list (ingress from
`0.0.0.0/0`), and on the host:

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

### 2. Install Docker

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
newgrp docker
docker compose version
```

### 3. Get the code and secrets

```bash
git clone <your-fork-or-copy> careerpilot
cd careerpilot

cp .env.example .env
nano .env
```

On the server, generate the two secrets there rather than copying your laptop's:

```bash
npm run passphrase -- "the production passphrase" --write   # needs Node; or use Docker below
```

If Node is not installed on the host, generate the hash inside a throwaway
container:

```bash
docker run --rm -v "$PWD":/app -w /app node:22-bookworm-slim \
  sh -c "npm ci --omit=optional >/dev/null && npx tsx scripts/set-passphrase.ts 'the production passphrase' --write"
```

…or simply run the one-off on your laptop and paste the hash into the server's
`.env`. Either way, set:

```ini
APP_PASSPHRASE_HASH="argon2id:v=19:..."
SESSION_SECRET="<32+ random characters>"
EMBEDDINGS="off"          # no model download on a small instance; scores stay deterministic
SITE_ADDRESS="jobs.example.com"   # or localhost for an IP-only test
```

`SITE_ADDRESS` is read by Caddy. With a real domain, point an **A record** (and
AAAA if you enabled IPv6) at the instance IP first; Caddy will obtain a
certificate automatically on first request.

### 4. Run

```bash
docker compose up -d --build
docker compose logs -f app
```

The entrypoint applies `prisma migrate deploy` against
`/app/data/careerpilot.db` and then starts `server.js`. The database lives on
the `careerpilot-data` volume, so rebuilds do not lose it.

Visit `https://jobs.example.com` (or `http://<ip>` with `SITE_ADDRESS=localhost`).

### 5. Seed or start clean

The container does not seed. If you want the sample rows:

```bash
docker compose exec app npx tsx prisma/seed.ts
```

### 6. Backups

```bash
docker compose exec app sh -c 'cp /app/data/careerpilot.db /app/data/backup.db'
docker compose cp app:/app/data/backup.db ./careerpilot-$(date +%F).db
```

Do this before upgrades. Or use **Settings → Download JSON** from the UI.

### 7. Updates

```bash
git pull
docker compose up -d --build
```

Migrations run on start. If a migration fails the container exits and the old
one is still serving; check `docker compose logs app`.

### Notes for ARM

`better-sqlite3` ships a `linux-arm64` prebuild. If your Node patch version has
no matching prebuild, the image build fails at `npm ci`; add `build-essential`,
`python3` and `make` to the `deps` stage and rebuild. On a 1 GB micro instance,
add a 2 GB swap file before building:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
```

---

## Vercel + Turso

Vercel's filesystem is read-only, so SQLite-on-disk is not an option there.
Turso is a hosted libSQL database with a free tier; the schema is byte-for-byte
the SQLite schema.

### 1. Create the database

The dashboard needs no installs: open <https://app.turso.tech>, **Create
Database**, name it `careerpilot`, then **Connect** and copy the
`libsql://careerpilot-<org>.turso.io` URL. Under **Tokens**, create one and copy
it too.

If you already have the CLI (macOS, Linux or WSL):

```bash
turso auth signup
turso db create careerpilot
turso db show careerpilot --url        # libsql://careerpilot-<org>.turso.io
turso db tokens create careerpilot     # copy this token
```

There is no native Windows CLI; it runs under WSL only.

### 2. Apply the schema

Use the ledger runner. It records each migration in `_schema_migrations`, checks
a SHA-256 checksum on later runs, and refuses to replay DDL over live data:

```bash
# macOS / Linux
DATABASE_URL="libsql://careerpilot-<org>.turso.io" \
TURSO_AUTH_TOKEN="<token>" \
npm run db:migrate:remote
```

```powershell
# Windows PowerShell
$env:DATABASE_URL = "libsql://careerpilot-<org>.turso.io"
$env:TURSO_AUTH_TOKEN = "<token>"
npm run db:migrate:remote
```

The live database was created by the old no-ledger script, so adopt it once.
`20261130151332_init` is already applied there; baseline it and let the runner
apply the billing and tenancy migrations:

```bash
npm run db:migrate:remote -- --baseline=20261130151332_init
```

Baselining only marks a migration as applied. The runner verifies the expected
tables and columns exist before writing the ledger row, so a wrong baseline
fails before anything changes. Use it only on an existing database.

Useful commands:

```bash
npm run db:migrate:remote -- --status      # applied / pending / checksum drift
npm run db:migrate:remote -- --dry-run     # print the plan, change nothing
npm run db:migrate:remote -- --help
```

The runner still uses the libSQL HTTP API and dependencies already installed:
no Turso CLI and no WSL. The Prisma CLI cannot reach Turso here because
`prisma.config.ts` has no driver adapter, so `prisma migrate deploy` remains the
local SQLite path (`npm run db:deploy`).

`scripts/apply-schema.mjs` is retired; it now exits with a pointer to the
runner so an old copy/pasted command cannot replay migrations.

To load the sample rows instead of starting empty, the seed honours the same
override:

```bash
DB_DRIVER=libsql DATABASE_URL="libsql://..." TURSO_AUTH_TOKEN="..." npm run db:seed
```

Or leave the database empty and add roles from the UI.

### 3. The libSQL adapter is already installed

`@prisma/adapter-libsql@7.10.1` and `@libsql/client` are in `package.json`.
`lib/db.ts` imports the adapter lazily, only when `DB_DRIVER=libsql`, so the
SQLite path never loads it. Nothing to install before deploying.

The lazy import goes through `lib/libsql-adapter.ts` with a literal
`import('./libsql-adapter')`. Keep that shape. A variable specifier (or
`webpackIgnore`) is invisible to Vercel's file tracer: the build succeeds, then
the function fails at runtime with `Cannot find package
'@prisma/adapter-libsql'`. If you refactor this, deploy once and check the
runtime logs for `/jobs`.

### 4. Deploy to Vercel

```bash
npm i -g vercel
vercel link
```

Set the environment variables in **Project → Settings → Environment Variables**
(or `vercel env add`):

| Name | Value |
|---|---|
| `DATABASE_URL` | `libsql://careerpilot-<org>.turso.io` |
| `TURSO_AUTH_TOKEN` | the token from step 1 |
| `DB_DRIVER` | `libsql` |
| `APP_PASSPHRASE_HASH` | the argon2id hash you generated |
| `SESSION_SECRET` | 32+ random characters |
| `APP_URL` | `https://your-deployment.vercel.app` (used in email links) |
| `RESEND_API_KEY` | Resend API key; omit locally to print links to the console |
| `MAIL_FROM` | a verified sender, e.g. `CareerPilot <hello@yourdomain>` |
| `REQUIRE_EMAIL_VERIFICATION` | `false`, or `true` once the sender is verified |
| `EMBEDDINGS` | `off` (the model is too large for a cold start) |

`package.json` already defines `vercel-build` (`prisma generate && next build`),
which Vercel runs automatically.

```bash
vercel --prod
```

### 5. Verify

Open the deployment URL, sign in, add a role. Then confirm in Turso:

```bash
turso db shell careerpilot "select count(*) from JobPosting;"
```

### Caveats

- **No CLI autofill.** `cli/assist.mjs` reads the local SQLite file and refuses
  to run with `DB_DRIVER=libsql`. Use the extension against the public URL
  (update `API_BASE` in `extension/popup.js` and `host_permissions` in the
  manifest).
- **Single user.** There is one passphrase and one profile row. Do not hand the
  URL to a team.
- **Cold starts.** The first request after idle pays a few hundred ms for the
  function and a Turso round trip.
- **Login rate limit is in-memory.** On a multi-instance serverless deployment
  each instance counts separately. That weakens the limiter; the argon2 cost is
  the real brake. For a strict limiter, put a shared store behind
  `lib/rate-limit.ts`.

---

## Platform-independent checks

Before either deployment:

```bash
npm run verify      # typecheck + unit + e2e
npm run build
```

After deploying:

1. `GET /login` loads.
2. A wrong passphrase is rejected; the right one signs you in.
3. **Jobs → Save and score** adds a row.
4. **Settings → Download JSON** returns a file.
5. `curl -I https://your-host` shows HSTS (Caddy path) or Vercel's headers.

## Rolling back

- Docker: `git checkout <previous-tag> && docker compose up -d --build`.
  Database migrations are forward-only; restore the backup taken in step 6 if a
  migration changed data.
- Vercel: **Deployments → previous → Promote to Production**. The Turso schema
  is unchanged by an app rollback.
