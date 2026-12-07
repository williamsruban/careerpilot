# CareerPilot AI

A job-search cockpit for full stack, Java and Laravel roles in Chennai,
Bangalore and remote. Each account keeps its own jobs, scores, letters and
answers. It captures a posting once, scores it against your own saved searches,
helps you prepare the application, fills forms with your own answers, and keeps
the follow-ups honest.

Nothing is scraped in bulk, nothing is submitted for you, and every score can
be explained in a sentence.

```
Overview   the three things that need you today, and the shape of the funnel
Jobs       capture a role, filter by family / city / score, open the detail
Pipeline   a kanban board where each stage schedules its own follow-up
Insights   applications per week, reply rate by family, score spread
Profile    the two paragraphs the matcher reads
Vault      the sixteen answers every application asks for
Autofill   the extension and CLI, and exactly what they refuse to do
Settings   what this instance runs on; export or delete everything
```

![Overview at 1440px, signed in with the sample data](docs/screenshots/overview-1440.png)

A phone-sized view: [overview-390.png](docs/screenshots/overview-390.png).

## What it is, and what it is not

**Is:** a local-first record keeper. Your jobs, your scores, your letters and
your answers live in one SQLite file you can copy, export or delete. The scorer
is deterministic; local embeddings are optional and only ever add 30%.

**Is not:** a scraper, a bulk applier, or an AI that writes claims about you.
The letter engine assembles sentences from facts you stored. The fill engine
types values you stored and has no code path that clicks a button.

## Stack

- Next.js 15 (App Router) and React 19, TypeScript
- Prisma 7 with SQLite via `better-sqlite3`, or libSQL for Turso
- Zod for every request body; argon2id passphrase or email + password;
  HMAC-signed session cookie scoped to a user id
- `@huggingface/transformers` (all-MiniLM-L6-v2) as an *optional* dependency
- Plain CSS design system, no UI framework

## Quick start

Requires Node 22.18 or newer.

```bash
npm install

# 1. Set your one passphrase. This writes APP_PASSPHRASE_HASH and, if empty,
#    SESSION_SECRET into .env.
cp .env.example .env
npm run passphrase -- "a long passphrase you will remember" --write

# 2. Create the database and load the sample data (optional but useful).
npm run db:migrate
npm run db:billing:seed   # owner user + Free/Pro plan rows
npm run db:seed

# 3. Run it.
npm run dev
```

Open <http://localhost:3000> and sign in with the passphrase. The passphrase is
the owner/admin door; `/register` creates a customer account with email and
password, with its own data.

The seed adds 12 roles, 3 saved searches, 6 applications at different stages
and a sample autofill rule, so the dashboard has something to show. To start
empty, skip `db:seed`.

> `npm run passphrase -- "a long passphrase" --write` replaces the hash in
> `.env`. That file stays out of git; the hash is the only way in.

## Accounts, plans and limits

- **Owner door:** the passphrase, mapped to `User(id="owner", role=ADMIN)`.
- **Customer door:** `POST /api/auth/register` (or `/register`), full name +
  email + password, argon2id, rate-limited. Every job, score, application and
  setting is scoped by `userId`.
- **Account safety:** single-use password reset and email verification links
  (hashed at rest), `User.status` (`ACTIVE`/`SUSPENDED`/`DEACTIVATED`), and
  `sessionVersion` so a reset or "sign out everywhere" invalidates old tokens.
  "Remember me" keeps the cookie for 30 days instead of 7.
- **Email:** Resend. Set `RESEND_API_KEY`, `MAIL_FROM` and `APP_URL`. Without a
  key in development, links print to the server console. Set
  `REQUIRE_EMAIL_VERIFICATION=true` once a sender is verified.
- **Free:** 10 job captures/day, 1 resume profile, 10 match analyses/day,
  2 resume tailorings/month, 3 interview packs/month, basic alerts.
- **Pro:** 100 job captures/day, 3 resume profiles, 100 match analyses/day,
  50 resume tailorings/month, 50 interview packs/month, advanced alerts and
  analytics. ₹199/month or ₹1,999/year; prices come from `lib/billing/plans.ts`
  and can be overridden with `CAREERPILOT_PRO_MONTHLY_PRICE` /
  `..._YEARLY_PRICE`.
- Limits are enforced server-side by `lib/billing/usage.ts` with an atomic
  conditional upsert. A failed operation refunds its reservation. Exceeding a
  limit returns `402` with `code: "UPGRADE_REQUIRED"`.
- **Resumes:** upload PDF, DOCX, TXT or Markdown, or paste text. Parsing is local
  and deterministic (`lib/resume/parse.ts`); nothing goes to an external parser.
  Edit a saved body inline and the parser re-runs on save.
- **Tailoring:** rebuilds a resume for a specific job with a fixed template,
  matched/gap keywords and suggestions. It never invents experience.
- **Interview prep:** a fixed question bank by role family, salted with the job
  and the answers in the vault.
- **Alerts:** deadlines and stale applications on both plans; strong-match
  suggestions are Pro. Alerts are deduplicated, readable and dismissable;
  `/overview` and `/alerts` refresh them, and a daily Vercel Cron hits
  `/api/cron/alerts` with `CRON_SECRET`.
- **Admin:** accounts with `role=ADMIN` see `/admin`, where they can search
  accounts, change a role or status and read the append-only audit log. The
  `owner` account is protected, an admin cannot change their own role/status,
  and suspending an account revokes its sessions immediately.
- **Billing:** `/pricing` sells Pro monthly or yearly as a one-time Razorpay
  order. The server computes the amount, verifies the payment signature and
  checks the order owner before granting Pro; the webhook repeats the same
  idempotent activation. Only Test Mode keys (`rzp_test_...`) are accepted; live
  keys are refused until go-live. Paying again extends the current period.
- **Extension tokens:** Settings issues one revocable token per browser. Only
  its SHA-256 hash is stored and the raw value is shown once; the extension
  sends it as a bearer token, so it can only reach its own account.

Billing uses Razorpay in Test Mode only. See [docs/SAAS.md](docs/SAAS.md) for
the phase log, the migration ordering on Turso, and the go-live checklist.

## The matcher, in one paragraph

Each job is scored out of 100: role family 40, keyword overlap 30, location 20,
recency 10. Every point produces a sentence on the job page. When local
embeddings are available, the description similarity is blended at 30% and the
scorer is marked `HYBRID`; otherwise it stays `DETERMINISTIC`. If the model
cannot load, the app says so in Settings and carries on — it never fails a
request because of an optional dependency.

Role detection is token-aware on purpose: `javascript` in a description does
not make a role Java, and a Java title outvotes several React mentions in the
body.

## Assisted autofill

Two surfaces, one engine (`extension/engine.js`):

| | Extension | CLI |
|---|---|---|
| Trigger | You click **Fill this form** | You run `npm run assist -- <url> --fill` |
| Scope | The tab you are looking at | The one URL you typed |
| Submit | Never. You press it. | Never. You press it. |
| Needs | Chrome, Developer mode | `agent-browser` |

Load the extension: `chrome://extensions` → Developer mode → **Load unpacked**
→ pick the `extension/` folder.

The popup starts with a **Connected to** panel near the top; it defaults to the
deployed instance and remembers whatever you type there. Point it at
`http://localhost:3000` to use the local copy instead.

Authentication is a per-device token, not your dashboard cookie. In the
dashboard open **Settings → Browser extension**, create a token, copy it once,
and paste it into the popup's **Extension token** field. The token can be
revoked there at any time, and one browser can never read another account's
data. Older builds that still send the session cookie keep working, but the
token path is the supported one.

```bash
# Dry run: print the plan, change nothing.
npm run assist -- https://boards.greenhouse.io/acme/jobs/123

# Fill, print a diff, leave the tab open for you to review and submit.
npm run assist -- https://boards.greenhouse.io/acme/jobs/123 --fill
```

The engine skips password fields, hidden inputs, checkboxes, search boxes and
submit controls. It reports free-text questions such as “why this company” as
*manual* and refuses to type into them. A field that already has a value is left
alone unless you explicitly ask to overwrite.

## Why LinkedIn is different

LinkedIn's user agreement prohibits automated access and scraping. This app
does not fetch linkedin.com at all: the job-capture endpoint refuses it and
points you at the extension, which only reads the page you already have open.
It never auto-submits, never navigates a queue and never runs on a timer. See
[docs/COMPLIANCE.md](docs/COMPLIANCE.md) for the rule-to-code mapping.

To add a LinkedIn role, open the posting in your normal browser session and
click **Save this job**. The extension reads the visible title, company,
location and description from that tab, posts them to the dashboard, and the
matcher scores the role against your three saved searches. Filter LinkedIn on
its own **Past 24 hours** setting; the app does not run searches for you.

The **Jobs** page also lists your nine target roles with Chennai, Bengaluru and
Remote links. Each one opens LinkedIn's own search, already filtered to the
past 24 hours and sorted newest first — the app never fetches those results.

You are still responsible for following each site's terms. If a site forbids
automation, enter it by hand.

## Tests

```bash
npm run typecheck     # TypeScript, strict
npm test              # 251 unit tests (vitest)
npm run test:security # live authz/IDOR smoke against a local production build
npm run providers:check # validate Resend/Razorpay keys without charging or sending
npm run test:e2e      # Playwright against a local fake ATS form
npm run verify        # all three
```

The e2e suite serves `tests/e2e/fake-ats.html` locally and asserts that the
engine fills fourteen fields, touches none of the decoys, and never fires the
submit handler.

## Deploy

Both paths are documented and use only free tiers:

- **Oracle Cloud Always Free VM**, Docker Compose and Caddy with automatic
  HTTPS — SQLite on a volume. See [docs/DEPLOY.md](docs/DEPLOY.md#oracle-always-free-vm).
- **Vercel + Turso** — the same schema through the libSQL adapter. See
  [docs/DEPLOY.md](docs/DEPLOY.md#vercel--turso).

Run `npm run deploy:check` before a production deploy; it lists the required
Turso, Resend, Razorpay and cron variables without printing their values. Run
`npm run providers:check` to confirm the provider keys authenticate without
creating an order or sending mail. The go-live sequence, migration order and
webhook URL are in
[docs/SAAS.md](docs/SAAS.md#20-phase-m8---deployment-readiness).

Full local setup, including the extension and CLI: [docs/SETUP.md](docs/SETUP.md).

## Project layout

```
app/            routes: (app) shell, api/, login, register
components/     server-rendered UI plus small client islands
lib/            matcher, capture, letters, reminders, auth, db, tenancy, billing
prisma/         schema, migrations, seed
extension/      MV3 manifest, engine.js, popup, capture
cli/            assist.mjs
tests/          unit (vitest) and e2e (playwright)
docker/         Caddyfile and entrypoint
docs/           setup, deploy, compliance
```

## License

MIT. See [LICENSE](LICENSE).
