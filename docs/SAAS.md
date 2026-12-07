# CareerPilot SaaS — architecture report and implementation log

Last updated: 2026-12-01

This document is the working record for the freemium upgrade. It starts with
what the code actually contains, because several assumptions in the brief do
not match this repository. Everything below was verified by reading the source,
not inferred from the product name.

---

## 1. Existing architecture

| Layer | Reality |
| --- | --- |
| Framework | Next.js 15.5 App Router, React 19.1, TypeScript 5.7, plain CSS (`app/globals.css`) |
| Rendering | Server Components for every page; Route Handlers for the JSON API |
| Backend | Same Next.js process; no separate service, queue, cron or worker |
| ORM | Prisma 7.10.1 with the `prisma-client` generator (`generated/client`) |
| Database | SQLite locally through `better-sqlite3`; libSQL/Turso in production. `lib/db.ts` picks the adapter from `DB_DRIVER` |
| Validation | Zod 3 |
| Auth | One shared passphrase, argon2id hash, HMAC-signed cookie |
| Money / billing | Nothing exists yet |
| Background jobs | Nothing exists yet |
| Email | Nothing exists yet |

The app is deliberately a **single-tenant personal cockpit**, not a multi-user
product. That is the central compatibility issue for this project (section 8).

## 2. Database schema (before this change)

`prisma/migrations/20261130151332_init` creates:

- `Profile` — exactly one row, `id = "owner"`
- `SearchProfile` — saved keyword/location searches, one per role family
- `ResumeVariant` — model exists, but no page or API uses it
- `JobPosting` — captured roles, unique `dedupeKey`, optional embedding
- `MatchScore` — per job × search score, unique `(jobId, searchProfileId)`
- `Application` — funnel state, notes, next action
- `AutofillRule` — per-host field mapping learned by the extension
- `EventLog` — append-only activity log
- `Setting` — key/value, currently only `autofill.dailyCap`

There is **no** `User`, `Plan`, `Subscription`, `Payment`, `UsageTracking`,
`WebhookEvent` or `Invoice` table, and no `userId` column anywhere. Every query
implicitly reads the owner's data.

## 3. Authentication flow

1. `POST /api/auth/login` accepts `{ passphrase }`.
2. `verifyPassphrase` compares against `APP_PASSPHRASE_HASH` (argon2id, params
   in the string, constant-time compare).
3. `issueSession` signs `{ sub: "owner", iat, exp }` with `SESSION_SECRET`
   (HMAC-SHA256) and sets `cp_session` — HttpOnly, SameSite=Lax, Secure in
   production, 7-day TTL.
4. `readSession` rejects anything whose signature fails, whose `sub` is not
   `"owner"`, or whose `exp` has passed.
5. `requireSession()` throws a 401-shaped error for API routes; the app layout
   redirects to `/login`.
6. Login is limited to 5 attempts per 15 minutes per IP, in memory.

There is no registration, no password reset, no user table, no role field and
no way for two people to have separate data.

## 4. API inventory

| Route | Methods | Notes |
| --- | --- | --- |
| `/api/auth/login` | POST | passphrase, rate limited |
| `/api/auth/logout` | POST | clears cookie |
| `/api/jobs` | POST, OPTIONS | manual or extension capture; scores it; refuses LinkedIn fetches |
| `/api/match` | POST | rescore one job or all |
| `/api/applications` | GET, POST | list / upsert by job |
| `/api/applications/[id]` | PATCH | status, notes, next action |
| `/api/profile` | PUT | singleton profile |
| `/api/answers` | GET, PUT, OPTIONS | answer vault, extension-readable |
| `/api/autofill-rules` | GET, PATCH | per-host mappings |
| `/api/fill` | POST, OPTIONS | records assisted fills against a daily cap |
| `/api/letters` | POST | deterministic cover letter |
| `/api/settings` | PATCH | only `autofill.dailyCap` |
| `/api/data/export` | GET | JSON export |
| `/api/data/wipe` | POST | destructive; requires `confirm: "DELETE"` |

Every handler calls `requireSession()`; mutations also check `isAllowedOrigin`,
which accepts the app's own origin and `chrome-extension://` /
`moz-extension://`. Extension routes add credentialed CORS headers.

## 5. Chrome extension

- Manifest V3, `popup.html`/`popup.js`, `content.js`, `engine.js`.
- Popup stores the dashboard base URL and a per-device token in
  `chrome.storage.local`, and sends the token as
  `Authorization: Bearer cp_ext_...` to `/api/answers`, `/api/jobs`, `/api/fill`.
  The dashboard cookie is only a fallback for older builds.
- `content.js` reads only the visible LinkedIn job pane or schema.org data from
  the page already open. It never navigates, queues or submits.
- `engine.js` fills forms but explicitly leaves submission to the user.
- The server never fetches `linkedin.com`.

No payment logic or provider token exists in the extension, and none will be
added.

## 6. Tests

- 10 unit files, **97 tests** before this change (auth, matcher, normaliser,
  capture, content script, engine, embeddings, letters, reminders, date format).
- 1 Playwright e2e spec (`tests/e2e/autofill.spec.ts`) against a local fake ATS.
- `import/ext-e2e.mjs` is a manual extension smoke test, not part of `npm test`.
- No route-handler tests, no database integration tests, no billing tests yet.

## 7. What the brief assumes that does not exist

| Brief assumption | Reality |
| --- | --- |
| User registration and multiple users | None. One passphrase, one owner row |
| "Inspect the Apify integration" | **No Apify code, dependency or env var exists.** Nothing to preserve. Job discovery is manual/extension capture |
| Resume upload | No upload, storage or parser. `ResumeVariant` has no UI or API |
| AI resume tailoring | No AI provider. `/api/letters` is a deterministic template using stored facts; optional local embeddings only help scoring |
| Interview preparation | None |
| Job alerts | None. `SearchProfile` rows are stored, but nothing schedules or emails |
| Admin / roles | None |
| `user_id` on subscriptions | No user table and no user ids |
| Payment provider | None |

**Consequence:** the Free/Pro feature list cannot all be enforced today because
several features do not exist. Phase 4 must either implement minimal versions
or label them as roadmap and avoid charging for them. Silently charging for
unbuilt features would violate the brief's own "do not advertise unlimited"
spirit and would be misleading.

## 8. Compatibility decisions

1. **Do not replace the passphrase login.** It stays as the owner/admin door.
   `User(id="owner")` is seeded with `role = ADMIN`; the session's `sub` maps to
   it. This is additive and keeps the live app working.
2. **Multi-tenant accounts are the gate for Phase 2.** Selling to customers
   requires more than one user and data isolation. The recommended path is
   additive: email + password registration alongside the passphrase, `userId`
   added to data tables with a backfill to `owner`, and every query scoped.
   That is a large, non-trivial change and needs explicit approval before it is
   applied to production. Path B (single-tenant billing for the owner only) is
   cheaper but is not a SaaS.
3. **Entitlements live in code, prices in env.** `lib/billing/plans.ts` is the
   source of truth. The `Plan` table mirrors rows for provider ids and price
   snapshots; no client can edit limits.
4. **Money is integer paise.** Display converts to rupees.
5. **Usage is counted server-side per authenticated user.** Atomic
   `INSERT … ON CONFLICT DO UPDATE` works on both SQLite and libSQL. Day and
   month boundaries use `APP_TIMEZONE` (default `Asia/Kolkata`).
6. **Nothing destructive.** The new migration only creates tables. Existing
   rows and tables are untouched.

## 9. Phase 1 — implemented

### Files

- `lib/billing/plans.ts` — plans, entitlements, prices, INR formatting.
- `prisma/schema.prisma` — `User`, `Plan`, `Subscription`, `Payment`,
  `UsageTracking`, `WebhookEvent`, `Invoice` plus enums.
- `prisma/migrations/20261130193208_saas_billing/migration.sql` — additive
  tables, indexes, foreign keys.
- `scripts/bootstrap-billing.ts` — idempotent owner + plan rows.
- `package.json` — `db:billing:seed`.
- `lib/env.ts`, `.env.example` — Razorpay and price variables.
- `tests/unit/billing-plans.test.ts` — 12 tests pinning limits and prices.

### Entitlements

| Limit | Free | Pro |
| --- | --- | --- |
| Jobs per day | 10 | 100 |
| Resume profiles | 1 | 3 |
| Match analyses per day | 10 | 100 |
| Resume tailoring per month | 2 | 50 |
| Interview prep per month | 3 | 50 |
| Analytics | basic | advanced |
| Job alerts | basic | advanced |

Prices: Free ₹0, Pro ₹199/month, Pro ₹1,999/year (16% saving). Env overrides:
`CAREERPILOT_PRO_MONTHLY_PRICE`, `CAREERPILOT_PRO_YEARLY_PRICE` (rupees).

### Migration commands

Local SQLite:

```bash
npx prisma migrate deploy
npm run db:billing:seed
```

Remote Turso (after the code is deployed; additive and safe):

```bash
DATABASE_URL="libsql://..." TURSO_AUTH_TOKEN="..." DB_DRIVER=libsql npm run db:billing:seed
```

The remote ledger runner described in section 13 now handles this. Do not run the
retired `scripts/apply-schema.mjs`; it exits with a pointer to the runner.

### Tests

`npx vitest run tests/unit/billing-plans.test.ts` — 12 passed.
Full suite and build are run at the end of the phase (see chat report).

## 10. Phase 2 — implemented

### Tenancy model

- Every data table now has `userId` with a foreign key to `User`:
  `Profile`, `SearchProfile`, `ResumeVariant`, `JobPosting`, `MatchScore`,
  `Application`, `AutofillRule`, `EventLog`, `Setting`.
- `Profile` is one row per user (`userId @unique`); its `id` is no longer the
  literal `"owner"`.
- Global uniques became per-user: `JobPosting(userId, dedupeKey)`,
  `AutofillRule(userId, host)`, `Setting(userId, key)`.
  `Application.jobId` stays unique because a job row belongs to exactly one
  user; two users capturing the same URL produce two separate job rows.
- Existing rows were backfilled to `userId = "owner"` by
  `20261201011000_tenancy_users`. The migration also inserts the owner `User`
  row if the database has none, so it is safe to apply before the billing
  bootstrap.
- `@default("owner")` on `userId` exists only so SQLite can add a required
  column to populated tables. Application code passes `userId` explicitly.

### Auth

- `Session.sub` is now a user id (`owner` or a cuid). The signature check is
  unchanged; the subject must match `[A-Za-z0-9_-]{1,64}`.
- `lib/tenancy.ts`: `currentUser`, `requireUser`, `requireAdmin`,
  `requirePageUser`. APIs return 401/403; pages redirect to `/login`.
- `POST /api/auth/register` (email, password ≥ 10, optional name) creates the
  user, a profile and the three default searches in one transaction.
  Rate-limited to 5 sign-ups/hour/IP.
- `POST /api/auth/login` accepts either `{ passphrase }` (owner) or
  `{ email, password }` (customer). Unknown accounts still pay an argon2
  comparison so timing does not reveal registration.
- `/register` page and a mode switch on `/login`; the passphrase door is
  unchanged.

### Usage enforcement

- `lib/billing/usage.ts` resolves the active plan (an `ACTIVE` subscription
  whose period has not ended, otherwise Free) and meters:
  - `jobs` — daily, 10 Free / 100 Pro.
  - `resume_match` — daily, 10 Free / 100 Pro.
- `reserve()` is a single conditional upsert:
  `INSERT … ON CONFLICT DO UPDATE … WHERE usageCount < limit`. Concurrent
  requests can never exceed the limit on SQLite or libSQL.
- `release()` refunds a reservation; `withUsage()` runs the operation and
  refunds automatically on failure. Nothing is charged for a rejected capture
  or a failed rescore.
- Over-limit responses are `402` with
  `{ code: "UPGRADE_REQUIRED", feature, plan, used, limit, window, period }`.
- Resume tailoring, interview prep and job alerts are **not** metered and not
  part of the paid promise yet (decision: roadmap, excluded from Pro).

### Enforced routes

- `POST /api/jobs` — daily capture limit, including extension saves. Duplicate
  links do not consume quota.
- `POST /api/match` — daily match analyses; the job must be owned by the
  caller.
- Every query in pages and API routes now filters by the session user. Export
  and wipe only touch that user's rows; wipe does not delete the account.

### Verification

- `npx prisma migrate deploy` — applied locally, three migrations recorded.
- `npx tsc --noEmit` — clean.
- `npx next build` — compiled.
- `npx vitest run` — **121 passed / 12 files** (10 usage tests, 2 new session
  tests).
- Live smoke test against `next dev`:
  owner passphrase login, registration, customer email login, exactly 10
  captures then `402 UPGRADE_REQUIRED` on the 11th, owner could not see the
  customer's applications or jobs, and deleting the test user cascaded all of
  its rows away.

## 11. Remaining phases

Phase 0 decisions changed the order. The agreed sequence is:

| Step | Scope | Gate |
| --- | --- | --- |
| M1 | Ledger-based Turso runner (**done**) | Reviewed |
| M2 | Auth completion: Resend, verification, reset, status, session version (**done**) | M1 |
| M3 | Missing paid features: resume upload/parsing, tailoring, interview prep, alerts (**done**) | M2 |
| M4 | Admin (owner-only admin), audit log, user management (**done**) | M3 |
| M5 | Razorpay Test Mode and billing pages (**done**) | M3/M4 |
| M6 | Per-device extension tokens and 402/403 handling (**done**) | M2 |
| M7 | Security/IDOR tests, regression, build (**done**) | All |
| M8 | Production migration, Vercel env, webhook URL, go-live (**readiness done; credentials pending**) | All |

## 12. Decisions and open items

1. **Tenancy:** additive multi-tenant accounts (chosen). The passphrase remains
   the owner/admin door; customers register with email and password.
2. **Unbuilt features:** the user chose to **build them before billing**:
   resume upload/parsing, tailoring, interview prep and job alerts. M3 built all
   four as deterministic features; billing still comes after M4/M5.
3. **"AI" wording:** the letter engine is deterministic. Keep calling it a
   cover letter, not AI tailoring, until a provider exists.
4. **Email:** Resend is the chosen transport for verification and reset. Locally
   the adapter may fall back to a console link when `RESEND_API_KEY` is absent.
5. **Account status:** `User.status` will be `ACTIVE` / `SUSPENDED` /
   `DEACTIVATED`, enforced in the session guard.
6. **Admin:** the passphrase owner is seeded as `ADMIN`, and M4 adds owner-only
   account management. An existing admin may promote a customer to `ADMIN`; there
   is no email-based or self-service admin creation path.
7. **Extension:** per-device revocable tokens, not the shared dashboard cookie.
8. **Enumeration:** registration returns 409 for an existing email. Acceptable
   for now; a generic response is the alternative.

## 13. Remote migration ledger — implemented

`scripts/migrate-remote.mjs` replaces `scripts/apply-schema.mjs`.

- Ledger table `_schema_migrations` (`name`, `checksum`, `applied_at`,
  `execution_ms`, `baseline`).
- Applies only pending folders, in timestamp order, and records each one after
  its SQL succeeds.
- SHA-256 checksums (CRLF-normalised) are verified on every run; drift stops the
  runner.
- `--baseline[=NAME]` adopts a database created by the old script. Before
  writing anything it checks the expected tables/columns exist, so a wrong
  baseline fails safely.
- Refuses to touch a populated CareerPilot database that has no ledger unless a
  baseline is supplied.
- `--status`, `--dry-run`, `--help`; `--allow-file` exists for tests only.
- `scripts/apply-schema.mjs` is a retired stub that exits with a pointer to the
  new runner.

Tests: `tests/unit/migrate-remote.test.ts` — 7 tests covering fresh apply,
idempotent re-run, dry-run, correct baseline adoption, refusal to baseline a
fresh database, refusal to replay a populated database, checksum drift and the
file-URL guard.

### Production migration procedure

The live database has `20261130151332_init` but not the billing or tenancy
migrations. Adopt it once, then apply the rest:

```bash
DATABASE_URL="libsql://careerpilot-<org>.turso.io" \
TURSO_AUTH_TOKEN="<token>" \
npm run db:migrate:remote -- --baseline=20261130151332_init
```

Then:

```bash
npm run db:billing:seed
```

No live Razorpay call, no production migration and no destructive operation has
been performed on customer data. The commands above have been tested against
temporary file databases, not against Turso.

## 14. Phase M2 — auth hardening

### Schema (`20261201030000_auth_hardening`)

- `User.status` (`ACTIVE` / `SUSPENDED` / `DEACTIVATED`, default `ACTIVE`).
- `User.sessionVersion` (default 0). A session token carries the value it was
  issued with; bumping the row invalidates every older token.
- `User.termsAcceptedAt`, `User.lastLoginAt`.
- `PasswordResetToken`, `EmailVerificationToken`: SHA-256 token hash, expiry,
  `usedAt`. Single use. Issuing a new token deletes the older unused ones.
- `RateLimitBucket`: durable counters for login, registration, reset, resend.

### Auth services

- `lib/auth.ts`: `issueSession(sub, { version, ttlMs })`, `sessionMatchesUser`,
  `sessionCookieOptions(ttlMs)`. Legacy tokens without `v` are read as version
  0. Test runs use cheap argon2 parameters; production keeps
  `m=65536,t=3,p=1`. Stored hashes carry their own parameters.
- `lib/auth-accounts.ts`: `registerAccount` (always `USER`), password login with
  a dummy-hash comparison for unknown emails, reset with `sessionVersion` bump,
  email verification.
- `lib/auth-tokens.ts`: issue/consume reset and verification tokens.
- `lib/auth-schemas.ts`: Zod rules for every request.
- `lib/mail.ts`: Resend over HTTP, console fallback in development, error in
  production when `RESEND_API_KEY` is missing. `APP_URL` builds links.
- `lib/rate-limit-store.ts`: atomic conditional upsert, window reset in SQL.

### Routes and pages

- `POST /api/auth/register` requires full name, email, 10+ character password,
  matching confirmation and accepted terms. Duplicate email → 409. Role is
  always `USER`.
- `POST /api/auth/login` takes `{ passphrase }` or `{ email, password }` plus
  `rememberMe` (30 days vs 7). Suspended accounts → 403; unverified addresses
  are refused only when `REQUIRE_EMAIL_VERIFICATION=true`.
- `POST /api/auth/logout` clears the cookie; `{ all: true }` also bumps
  `sessionVersion`.
- `POST /api/auth/forgot-password` always answers `{ ok: true }`.
- `POST /api/auth/reset-password` consumes a single-use token.
- `POST /api/auth/resend-verification` and `GET /api/auth/verify-email`.
- Pages: `/register`, `/login` (remember me, forgot link, status notices),
  `/forgot-password`, `/reset-password`, `/verify-email`, `/terms`.

### Configuration

```
APP_URL=https://your-production-origin
RESEND_API_KEY=re_...
MAIL_FROM="CareerPilot <hello@yourdomain>"
REQUIRE_EMAIL_VERIFICATION=false   # true once a sender is verified in Resend
```

Without `RESEND_API_KEY` in development the link is printed to the server
console as `[mail:dev] ...`; production refuses to fake a send.

### Tests

`tests/unit/auth-accounts.test.ts` — 22 tests: USER role enforcement, duplicate
email, name/terms persisted, suspended login, unknown email, reset single-use
and replay, expiry, session revocation, verification tokens, durable rate
limits, session version/ttl/tampering. `tests/unit/auth.test.ts` and the usage
tests were updated for the new columns and session signature.

Full suite: **150 passed / 14 files**. `tsc` clean, `next build` compiled.

### Pending after M2

- Confirm `RESEND_API_KEY` and a verified sender before turning on
  `REQUIRE_EMAIL_VERIFICATION`.
- The owner account has no email; it signs in with the passphrase only.
- Audit logging for admin actions is M4.

## 15. Phase M3 - deterministic paid features

M3 adds the four features the earlier plan marked as missing. There is still no
AI provider and no Apify call: parsing, tailoring, questions and alerts are all
plain rules over the user's own rows.

### Schema (`20261202090000_resume_interview_alerts`)

- `ResumeVariant` gains `sourceFilename`, `parsedJson` and `updatedAt`.
- `ResumeTailoring` stores one template pass: variant, job, output markdown,
  matched keywords and gaps.
- `InterviewPack` stores generated questions, optionally tied to a job, and is
  kept when the job is deleted (`onDelete: SetNull`).
- `Alert` stores derived alerts. `@@unique([userId, dedupeKey])` makes
  regeneration idempotent; `readAt` and `dismissedAt` survive a refresh.

### Resume upload and parsing

- `lib/resume/extract.ts` reads PDF (`unpdf`), DOCX (`mammoth`), TXT and
  Markdown. Files are parsed locally; the 5 MB limit is enforced before parse.
  Legacy `.doc` and scanned PDFs without a text layer are rejected with a plain
  explanation.
- `lib/resume/parse.ts` finds the name, email, phone, links, sections, skills,
  seniority hint and warnings. It also picks up role vocabulary from bullets, so
  a resume that mentions Next.js in experience still contributes the skill.
- `lib/resume/service.ts` owns create/update/delete and the
  `resumeProfiles` limit (Free 1, Pro 3), counted from the user's own rows.
  The first resume becomes the default; deleting the default promotes the oldest
  remaining one.
- `app/api/resumes` accepts JSON paste or multipart upload;
  `app/api/resumes/[id]` supports read/update/delete. `/resumes` shows parsed
  details and warnings before the user trusts them.

### Tailoring, interview prep and alerts

- `lib/resume/tailor.ts` rebuilds a resume from the parsed sections with a fixed
  template. Experience, projects and education are copied verbatim; the summary
  and skill order are adjusted to the job. Missing keywords become suggestions,
  never invented history. `POST /api/resumes/[id]/tailor` stores each pass.
- `lib/interview/bank.ts` is a fixed behavioural bank plus a technical bank per
  role family, role-specific prompts built from the job, and logistics prompts
  that quote the answer vault. `POST /api/interview` stores a pack.
- `lib/alerts.ts` derives deadline, due-soon, stale-application and
  high-match alerts. Sort order is kind first (due, soon, stale, match), then
  date. `syncAlerts` upserts by dedupe key and dismisses alerts whose reason has
  gone away (the deadline moved, the job was tracked, the application advanced);
  a manual dismissal is never undone. Free accounts never see the advanced
  high-match alerts.
- Resume uploads are limited to 20 per user per hour in addition to the plan
  slot check, so an exhausted plan cannot be used to burn PDF parsing work.
- Pages: `/resumes`, `/interview`, `/alerts`; job detail gains a tailor panel and
  an interview link. The rail shows an unread alert count.
- Alerts refresh on `/overview` and `/alerts`, and by a protected daily cron
  (`/api/cron/alerts`, authenticated with `CRON_SECRET`). The authenticated
  layout only reads the unread count, so navigation no longer writes alert rows.
- A resume body can be edited inline on `/resumes`; saving re-runs the parser and
  refreshes the stored summary and tags.

### Meters

`lib/billing/usage.ts` now meters `resume_tailoring` (monthly Free 2 / Pro 50)
and `interview_prep` (monthly Free 3 / Pro 50) in addition to daily jobs and
match analyses. Tailoring and interview writes reserve before doing work and
refund if the write fails.

### Security

Every new service takes the verified user id from the session. Reads, updates
and deletes filter by both row id and `userId`; a cross-user request returns 404
rather than leaking whether the row exists. Alert updates use
`updateMany({ where: { id, userId } })`, so the ownership check is part of the
write.

### Tests

New files: `tests/unit/resume.test.ts` (parse, tailoring determinism, interview
bank), `tests/unit/resume-service.test.ts` (plan limits, default rules, IDOR),
`tests/unit/alerts.test.ts` (dedupe keys, plan gating, ordering),
`tests/unit/cron.test.ts` (cron auth) and new monthly meter cases in
`tests/unit/usage.test.ts`. The remote-migration test was updated for the fifth
migration.

Full suite: **189 passed / 18 files**. `tsc` clean, `next build` compiled. Live
smoke on port 3101: **24/24** checks, including Free 402s and four IDOR attempts.

### Pending after M3

- A scanned PDF with no text layer must still be pasted manually.
- Alerts are in-app only. The daily cron refreshes them, but there is no
  email/push transport and no delivery guarantee while the deployment sleeps.
- Set `CRON_SECRET` in production; without it the cron endpoint returns 503.

## 16. Phase M4 - owner-only administration

M4 adds a single admin surface, `/admin`, available only to accounts whose
`role` is `ADMIN` in the database. Registration still always creates `USER`;
there is no endpoint that promotes an account without an existing admin.

### Schema (`20261202124609_admin_audit`)

`AuditLog` is append-only. It stores the actor id, target id, a stable action
verb and a small JSON summary of the changed fields. Both user relations use
`onDelete: SetNull`, so deleting an account keeps the history without keeping a
link to the person. Passwords, session tokens and payment secrets are never
written to it. This is separate from `EventLog`, which is per-user activity and
is deleted with the account.

### Guards

- `requireAdmin()` re-reads the account on every API request and rejects a
  non-admin with 403.
- `requirePageAdmin()` redirects a signed-in customer to `/overview`, so `/admin`
  does not advertise itself; the API still returns 403.
- The admin service re-checks the actor's role inside the transaction that makes
  the change. A forged or stale session cannot promote anyone.
- The original `owner` account is immutable through this UI. It is the passphrase
  door, so suspending or demoting it would lock the operator out.
- An admin cannot change their own role or status.
- The last active admin cannot be suspended or demoted.
- Suspending, deactivating or reactivating bumps `sessionVersion`, so existing
  sessions are revoked immediately and a reactivated account must sign in again.

### What the page shows

- Counts: accounts, active, suspended, Pro, admins.
- Each account: name, email, role, status, current plan and period end, job /
  application / resume counts, last sign-in and creation date.
- A search box filters the already-loaded list by name, email or id.
- Role and status selects PATCH one field at a time; no password hash, token or
  payment value is ever returned.
- The audit log shows the latest 40 changes with actor, action, target and the
  changed fields.

APIs: `GET /api/admin/users`, `PATCH /api/admin/users/[id]` (exactly one of
`status` or `role`), `GET /api/admin/audit`.

### Tests

`tests/unit/admin.test.ts` — 15 tests: a customer actor is rejected, missing
target is 404, self and owner changes are blocked, suspension bumps the session
version, reactivation bumps it again, no-op updates write no audit noise,
promotion and demotion record the actor, unknown roles are rejected, plan
display honours expiry, filters work, the view never exposes password hashes or
session versions, corrupt audit JSON is tolerated and audit ordering/limit is
stable.

Full suite: **204 passed / 19 files**. `tsc` clean, `next build` compiled.

### Pending after M4

- No account creation or deletion from the admin page; customers self-register
  and deletion is still the settings wipe flow.
- There is no admin impersonation and no email to a suspended customer.
- Billing and per-device extension tokens remain M5 and M6.

## 17. Phase M5 - Razorpay Test Mode

The pricing page is `/pricing` and is linked from the rail and from Settings.
It renders Free, Pro monthly and Pro yearly cards from `lib/billing/plans.ts`;
the browser never supplies a price.

### Test Mode only

`lib/billing/razorpay.ts` accepts a key id only when it starts with `rzp_test_`.
A live key produces a 503 before any request to Razorpay. The key secret and the
webhook secret stay on the server; checkout returns only the public key id that
Checkout needs. Prices use integer paise from the catalogue.

### Schema (`20261207085640_billing_checkout`)

`CheckoutOrder` stores the server-side order: user, Razorpay order id, receipt,
plan, interval, amount, status and the eventual payment id. `providerOrderId`
and `receipt` are unique. The `CREATED -> PAID` conditional update is what makes
activation idempotent.

The plan is sold as a one-time order for a period (one month or one year), not a
silent recurring charge. Paying again extends the current Pro period from its
end rather than restarting it.

### Flow

1. `POST /api/billing/checkout` requires a session, rate-limits to 10 attempts
   an hour, looks up the offer by id, creates a Razorpay order with the
   catalogue amount and inserts a `CheckoutOrder`.
2. Razorpay Checkout runs in the browser with that order id.
3. `POST /api/billing/verify` checks the payment signature with the key secret
   and checks the order belongs to the signed-in user before calling the shared
   activation.
4. `POST /api/billing/webhook` verifies `x-razorpay-signature` over the raw body,
   records the event in `WebhookEvent` (unique provider event id), and calls the
   same activation. A duplicate delivery is acknowledged without applying twice;
   a failed delivery returns 500 so Razorpay retries, and the recorded `FAILED`
   row is retried rather than treated as finished.

Activation creates or extends the Pro `Subscription`, upserts the `Payment`,
issues one `Invoice` per payment and marks the order paid. The active-plan query
in `lib/billing/usage.ts` then returns `PRO` for every feature meter.

### Tests

`tests/unit/razorpay.test.ts` — 13 tests: missing/live key refusal, HMAC payment
signatures, tampering and length, raw webhook signatures, payload extraction and
event classification, server-side order amount, non-positive amount refusal,
provider rejection as 502 and no network call when unconfigured.

`tests/unit/billing-checkout.test.ts` — 10 tests: one-time activation grants Pro
and writes payment/invoice, browser plus webhook idempotency, extending an
active period, restarting after expiry, yearly duration, unknown/failed orders,
a payment id that belongs to another account (rolled back), failed-order
transitions and receipt shape.

Full suite: **227 passed / 21 files**. `tsc` clean, `next build` compiled.

### Pending after M5

- Real Test Mode keys and the webhook URL must be set in Vercel. Without them
  checkout returns a clear 503 and the pricing page still renders.
- There is no auto-renewal, cancellation UI, refund flow or credit note; a
  payment is a one-time period.
- Invoices are internal records, not a tax-compliant invoice series.

## 18. Phase M6 - Per-device extension tokens

The extension no longer relies on the dashboard cookie. Settings now issues a
revocable token per browser, and the popup sends it as
`Authorization: Bearer cp_ext_...` to `/api/answers`, `/api/fill` and
`/api/jobs`.

### Schema (`20261207090714_extension_tokens`)

`ExtensionToken` stores the owner, a device name, a unique SHA-256 hash of the
token, optional expiry, `lastUsedAt` and `revokedAt`. The raw value is generated
with 32 random bytes and returned exactly once; it is never written to the
database, logs or the token list. Ten active tokens per account is the cap.

### Authentication

`requireExtensionUser(request)` in `lib/tenancy.ts`:

- Uses a bearer token when present and resolves it to an active account.
- Never falls back to the dashboard cookie when a bearer token is present but
  invalid: a wrong token is a 401 even if the browser has a valid session.
- Falls back to the normal cookie guard when no bearer token is sent, so the
  web app and older extension builds keep working.
- Rejects revoked, expired, malformed and suspended-account tokens.

The token routes themselves are cookie-only, so a device token cannot create
more tokens. Revoking another account's token returns 404, exactly like an
unknown id. CORS now allows the `authorization` request header for extension
origins.

### Dashboard

Settings shows active/revoked devices with created and last-used times. Creating
a token shows the raw value once with a copy button; revoking takes effect on
the next request. The extension popup stores the token in
`chrome.storage.local` beside the dashboard URL and reports 401/403 clearly.
The plan meter already returns 402 with an upgrade message when a Free limit is
reached, and the popup surfaces the server's message.

### Tests

`tests/unit/extension-tokens.test.ts` — 13 tests: prefix and entropy, hash-only
storage, one-time display, per-account listing, active-token cap, valid
authentication and `lastUsedAt`, cross-user token resolution, malformed/empty/
revoked/expired/suspended rejection, and revoke ownership.

Live smoke: 22/22 checks covering preflight headers, token creation, list
hygiene, bearer read/write, cross-user isolation, invalid bearer not falling
back to a cookie, cookie compatibility, cross-user revoke (IDOR), no token
minting with a bearer, immediate revocation, expiry, suspension and plaintext
storage.

Full suite: **240 passed / 22 files**. `tsc` clean, `next build` compiled.

### Pending after M6

- Tokens do not rotate automatically; create a new one and revoke the old.
- There is no per-token scope (read-only, jobs-only); every token has the same
  access as its owner.
- Extension builds before this change still work through the cookie path until
  they are updated.

## 19. Phase M7 - Security regression suite

M7 adds two layers on top of the per-phase tests.

### Route guards (`tests/unit/guards.test.ts`, 11 tests)

The session source and Prisma are mocked so the guard rules are asserted
directly:

- no session, a deleted account, a suspended account and an old
  `sessionVersion` are rejected;
- a customer is refused by `requireAdmin`, an admin is accepted;
- an absent bearer token falls back to the cookie path, while a valid token
  takes the identity from the token even when another user is signed in;
- an invalid bearer token is a 401 and never falls back to a valid cookie.

### Live security smoke (`scripts/security-smoke.mjs`, 23 checks)

Run a production build on port 3101 and `npm run test:security`. It registers
two throwaway accounts and checks:

| Class | Checks |
| --- | --- |
| Unauthorized | every private GET is 401 anonymously; profile, settings, checkout and alert mutations are 401 |
| Privilege escalation | a customer cannot promote themselves or read accounts/audit; registration ignores a supplied role; the role is unchanged after the attempt |
| IDOR | another account's resume, application, alert and extension token answer 404, and the refused writes leave the rows untouched |
| Data leakage | export, application lists, alert lists and device-token vault reads contain only the caller's rows; admin payloads carry no password hash, token hash or session version; Alice's wipe leaves Bob's job intact |

The script cleans its accounts and rate-limit buckets in a `finally` block. It
uses the local SQLite file, so it must not be pointed at production.

Full suite: **251 passed / 23 files**. `tsc` clean, `next build` compiled.

### Pending after M7

- This is a security regression net, not a penetration test or a third-party
  audit.
- CSRF is mitigated with an origin check and same-site cookies but there is no
  per-request CSRF token.
- There is no security header policy (CSP/HSTS) beyond what Vercel sets.
- Dependency scanning and secret scanning are not wired into CI.

## 20. Phase M8 - Deployment readiness

The code is ready for the Vercel + Turso path. The Resend and Razorpay Test
Mode values were supplied and validated locally; Turso credentials are still
absent. M8 therefore ships a preflight, a provider check, an exact migration
order and a go-live checklist; it does not run a remote migration or deploy.

### Preflight (`npm run deploy:check`)

`scripts/check-deploy.mjs` reads `.env` (or the process environment), prints
`OK` / `WARN` / `MISS` for each production variable and exits non-zero when a
required value is absent. It never prints a value and never calls Turso or
Razorpay. With the supplied provider keys the local result is:

```text
10 set, 1 warning(s), 3 missing
```

The three remaining values are Turso URL, `DB_DRIVER=libsql` and the Turso
token. `EMBEDDINGS=off` is the warning for serverless.

### Provider check (`npm run providers:check`)

`scripts/check-providers.mjs` authenticates both providers without creating an
order, charging a card or sending mail unless `--send-test` is passed.

- Razorpay: authenticated in Test Mode and the server-created order flow was
  verified end-to-end (`₹199` monthly and `₹1,999` yearly, both `order_...`).
- Resend: the key is a **sending-only** key, so reading `/domains` returns 401.
  With `--send-test` it accepted a message to `delivered@resend.dev`, which
  proves the key works but not that customer delivery works.

**Email caveat:** `MAIL_FROM` currently uses `onboarding@resend.dev`. That sender
only delivers to the Resend account owner. Verify a domain, set
`MAIL_FROM` to an address on it, send one real test, then set
`REQUIRE_EMAIL_VERIFICATION=true`.

### Migration order

The production database has only the initial schema. Baseline it once, then
apply the remaining seven migrations in this order:

```text
20261130151332_init                     baseline (already applied)
20261130193208_saas_billing
20261201011000_tenancy_users
20261201030000_auth_hardening
20261202090000_resume_interview_alerts
20261202124609_admin_audit
20261207085640_billing_checkout
20261207090714_extension_tokens
```

```powershell
$env:DATABASE_URL = "libsql://careerpilot-<org>.turso.io"
$env:TURSO_AUTH_TOKEN = "<token>"
npm run db:backup:remote -- --out=backups/before-m8.json
npm run db:migrate:remote -- --baseline=20261130151332_init
npm run db:migrate:remote -- --status
npm run db:billing:seed
```

`tenancy_users` rebuilds `Application`, `JobPosting`, `Profile`, `MatchScore`,
`ResumeVariant`, `SearchProfile`, `AutofillRule`, `EventLog` and `Setting` to
add the owning `userId`, copying every row first. That is why the JSON backup
comes before the baseline. It contains customer data, so `backups/` is ignored
by git and the file should be deleted after verification.

Deploy the app only after `--status` shows no pending migration. A brand-new
database skips the baseline and applies all eight.

The Turso URL and token in Vercel are stored as sensitive variables, so neither
`vercel env pull` nor the Vercel API returns their values (the CLI writes
`[SENSITIVE]`). Copy both from the Turso dashboard when running the migration;
they cannot be recovered from the Vercel project.

### Vercel variables

`DATABASE_URL`, `TURSO_AUTH_TOKEN`, `DB_DRIVER=libsql`, `SESSION_SECRET`,
`APP_PASSPHRASE_HASH`, `APP_URL`, `CRON_SECRET`, `RESEND_API_KEY`, `MAIL_FROM`,
`REQUIRE_EMAIL_VERIFICATION`, `RAZORPAY_KEY_ID` (`rzp_test_...`),
`RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `EMBEDDINGS=off`. The pricing
overrides are optional. None of the Razorpay values may be exposed to the
browser or the extension; only the checkout response carries the public key id.

### External setup

- **Turso:** create `careerpilot`, copy the `libsql://` URL and a database token.
- **Resend:** verify a sender, create an API key, set `MAIL_FROM` and
  `APP_URL=https://careerpilot-bice-sigma.vercel.app`. Set
  `REQUIRE_EMAIL_VERIFICATION=true` once delivery works.
- **Razorpay Test Mode:** webhook URL is
  `https://careerpilot-bice-sigma.vercel.app/api/billing/webhook`, subscribed to
  `payment.captured`, `order.paid` and `payment.failed`. Use the same value in
  `RAZORPAY_WEBHOOK_SECRET`.
- **Vercel Cron:** `vercel.json` already calls `/api/cron/alerts` at 01:00 UTC;
  set `CRON_SECRET` and Vercel sends it as a bearer token.

### Go-live sequence

1. Fill the env values, then `npm run deploy:check` until it reports no missing
   value.
2. Run the baseline migration, `--status`, and `db:billing:seed` against Turso.
3. Deploy the commit; `vercel-build` runs `prisma generate && next build`.
4. Register a customer, sign in, capture and score a job.
5. Run one Test Mode payment and confirm exactly one active subscription, one
   paid invoice and one `PROCESSED` webhook row.
6. Create and revoke an extension token; the revoked call must be 401.
7. Sign in as the passphrase owner, open `/admin`, promote and demote a test
   account, and confirm the audit rows.
8. Only after that, swap in live Razorpay keys and remove the Test Mode guard
   deliberately; it is code, not configuration.

### Not done here, on purpose

- No remote migration ran: `DATABASE_URL` is the local SQLite file and
  `TURSO_AUTH_TOKEN` is absent.
- Nothing was deployed or pushed.
- No Resend or Razorpay account was created; those need the operator's login.
- The owner account has no email, so it uses the passphrase door and cannot use
  forgot-password until an email is attached.
- There is no CI workflow, uptime monitor or backup schedule for Turso.
