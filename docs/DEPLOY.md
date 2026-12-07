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
apply the remaining seven migrations in order:

```text
20261130193208_saas_billing
20261201011000_tenancy_users
20261201030000_auth_hardening
20261202090000_resume_interview_alerts
20261202124609_admin_audit
20261207085640_billing_checkout
20261207090714_extension_tokens
```

```bash
npm run db:migrate:remote -- --baseline=20261130151332_init
npm run db:migrate:remote -- --status
npm run db:billing:seed
```

Take a logical backup first, because `tenancy_users` rebuilds several tables to
add the owning `userId`:

```bash
npm run db:backup:remote                     # writes backups/turso-<timestamp>.json
npm run db:backup:remote -- --out=backups/before-m8.json
```

`backups/` is git-ignored and the file contains customer rows. Delete it once
`--status` and a spot check look right.

Nothing in `--status` may be pending before the Vercel deploy that needs it. A
brand-new database needs no baseline: `npm run db:migrate:remote` applies all
eight.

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
| `CRON_SECRET` | 16+ random characters; `/api/cron/alerts` refuses to run without it in production |
| `RAZORPAY_KEY_ID` | `rzp_test_...` from Razorpay Test Mode |
| `RAZORPAY_KEY_SECRET` | Test Mode key secret; server-only |
| `RAZORPAY_WEBHOOK_SECRET` | the secret set on the Razorpay webhook |
| `EMBEDDINGS` | `off` (the model is too large for a cold start) |

`npm run deploy:check` prints which of these are missing without revealing any
value. Add `--no-email` or `--no-billing` while a provider is still unconnected.

The Razorpay webhook URL is:

```text
https://your-deployment.vercel.app/api/billing/webhook
```

Subscribe it to `payment.captured`, `order.paid` and `payment.failed`, and put
the same secret in `RAZORPAY_WEBHOOK_SECRET`. Webhook delivery is idempotent.

Vercel Cron calls `/api/cron/alerts` at 01:00 UTC daily; Vercel sends
`Authorization: Bearer $CRON_SECRET`. After the bills start, run
`npm run db:billing:seed` once so the `Plan` rows exist for invoices.

`package.json` already defines `vercel-build` (`prisma generate && next build`),
which Vercel runs automatically.

```bash
vercel --prod
```

### 5. Verify

Open the deployment URL and walk the customer path:

1. Register a new account; it lands on `/overview` as `USER`.
2. Sign out and back in with email and password.
3. Forgot password sends a Resend link when email is configured; otherwise the
   link appears in the Vercel function log.
4. Capture a job, score it, and check `/pricing`.
5. With Test Mode keys, buy Pro with a Razorpay test card; `/pricing` shows the
   current period and the webhook log shows one processed event, not two.
6. In Settings, create an extension token and confirm the popup can read the
   vault. Revoke it and confirm the next call is 401.

Then the admin path: sign in with the passphrase (the seeded `owner` account)
and open `/admin`. Promote one test account to `ADMIN`, confirm it can read the
audit log, then demote it. A customer must be redirected away from `/admin`.

Finally, confirm in Turso:

```bash
turso db shell careerpilot "select count(*) from _schema_migrations;"
turso db shell careerpilot "select key, interval from Plan;"
```

### Caveats

- **No CLI autofill.** `cli/assist.mjs` reads the local SQLite file and refuses
  to run with `DB_DRIVER=libsql`. Use the extension against the public URL
  (update `API_BASE` in `extension/popup.js` and `host_permissions` in the
  manifest).
- **Multi-user.** Registration is open; the first account is the passphrase
  owner. Customers cannot reach `/admin`. Plan limits are enforced per account,
  so a shared URL is fine, unlike the earlier single-user build.
- **Extension tokens.** The popup uses a per-device token, not the dashboard
  cookie. Users create it under Settings and can revoke it there.
- **Cold starts.** The first request after idle pays a few hundred ms for the
  function and a Turso round trip.
- **Rate limiting is in the database.** `RateLimitBucket` is shared across
  serverless instances, unlike the old in-memory limiter. Login still pays the
  argon2 cost as the real brake.

---

## Platform-independent checks

Before either deployment:

```bash
npm run deploy:check  # production env shape, no values printed
npm run verify        # typecheck + unit + e2e
npm run build
```

After starting a local production build, run the live security smoke:

```bash
npm run test:security
```

After deploying:

1. `GET /login` loads.
2. A wrong passphrase is rejected; the right one signs you in as the owner.
3. Registration creates a `USER`; signing in with email works.
4. **Jobs → Save and score** adds a row, and `/pricing` renders both plans.
5. **Settings → Download JSON** returns only that account's data.
6. Settings issues and revokes an extension token.
7. `curl -I https://your-host` shows HSTS (Caddy path) or Vercel's headers.

## Rolling back

- Docker: `git checkout <previous-tag> && docker compose up -d --build`.
  Database migrations are forward-only; restore the backup taken in step 6 if a
  migration changed data.
- Vercel: **Deployments → previous → Promote to Production**. The Turso schema
  is unchanged by an app rollback.
