# Compliance and boundaries

This document is the honest version of “what the tool will and will not do”,
with the code that enforces each line. It is not legal advice. You are
responsible for following the terms of every site you use.

## 1. LinkedIn is never fetched by the server

LinkedIn's User Agreement prohibits scraping and automated access, and
unauthenticated requests are answered with a login wall regardless. So the
server does not request linkedin.com at all.

- `lib/capture.ts` — `NEVER_FETCH` lists `linkedin.com`, `www.linkedin.com` and
  `linkedin.cn`; `isBlockedForFetch()` rejects the host and every subdomain.
- `app/api/jobs/route.ts` — when a URL is blocked and the user did not supply
  the text themselves, the endpoint returns `422` with `needsManual: true` and
  a message telling them to use **Save this job** in the extension or paste the
  description.
- `extension/content.js` — runs only in the tab the person already has open.
  It reads schema.org `JobPosting` data when the site publishes it, otherwise
  the visible heading and description. It makes no network requests.

The extension is the only path by which LinkedIn content enters the app, and it
is driven by a click on the page the user opened. If you would rather not use
automation on LinkedIn at all, enter the role by hand from **Jobs**.

## 2. Nothing is ever submitted for you

There is no code path that clicks a submit control, calls `form.submit()`, or
sends an application to a job board.

- `extension/engine.js` — the engine's only mutations are setting `.value`,
  selecting an `<option>`, and dispatching `input`, `change` and `blur` events.
  It contains no `.click(`, `.submit(`, `.requestSubmit(`, `fetch(`,
  `XMLHttpRequest`, `window.open` or `location` assignment.
- `isSubmitControl()` — submit-typed buttons and images, and anything whose
  label reads submit / send / apply / continue / finish / confirm, are treated
  as off-limits. `apply()` refuses an entry whose element turns out to be one.
- `tests/unit/engine.test.ts` — asserts the structural guarantees above and
  that clicking submit after a fill does not fire the submit handler.
- `tests/e2e/autofill.spec.ts` — loads the engine into a real browser against a
  local fake ATS form and checks that the submit button was never pressed.

The person reviews the filled fields and presses submit themselves. The UI says
so on the job page and in the popup.

## 3. No bulk runs, no navigation, no schedules

- `cli/assist.mjs` refuses `--all`, `--batch`, `--queue`, globs, and more than
  one URL per invocation. It opens exactly the URL typed on the command line.
- The extension acts on the active tab only, and only after a click.
- There is no queue, no background worker, no cron and no timer anywhere in the
  fill path. The reminders in the dashboard are dates shown to you; they do not
  perform actions.
- `app/api/fill/route.ts` counts fills per 24 hours server-side. The cap
  (default 20, editable in **Autofill**) cannot be bypassed by the extension
  because the server refuses the request.

## 4. No guessing, and no invented claims

- **Answers:** the fill engine only types values from your answer vault. Empty
  values are skipped. Free-text questions (“why this company”, cover letters)
  are classified as `manual` and never filled.
- **Sensitive fields:** password, hidden, checkbox, radio, file, color, range
  and search inputs are excluded before planning.
- **Letters:** `lib/letters.ts` is deterministic. Every sentence is assembled
  from your stored profile, the job's own title/company, and your vault. It
  cannot invent an employer, a metric or a skill.
- **Scores:** `lib/match.ts` produces a sentence for every point it awards,
  shown on the job page. The optional embedding blend is labelled `HYBRID` and
  capped at 30% so a semantic score can never masquerade as a deterministic
  match.

## 5. Data stays where you put it

- One SQLite file by default. No analytics, no telemetry, no third-party API.
- The only outbound requests are: the optional one-time model download, and a
  single fetch of a public job URL you pasted that is not LinkedIn.
- That fetch identifies itself honestly (`CareerPilotBot/1.0`), has an 8-second
  timeout, accepts HTML only, and refuses private/loopback hosts to avoid SSRF.
  It does not follow a crawl frontier or retry aggressively.
- **Settings → Download JSON** exports every table. **Delete everything** wipes
  them. Both are one request and require a signed-in session.

## 6. Access control

- One passphrase, hashed with argon2id (m=65536, t=3, p=1) in
  `APP_PASSPHRASE_HASH`. It is never stored in the database.
- Login is rate-limited to 5 attempts per 15 minutes per IP
  (`lib/rate-limit.ts`), and the argon2 cost is the second brake.
- The session is an HMAC-SHA256 signed, `HttpOnly`, `SameSite=Lax` cookie with
  a 7-day expiry. There is no third-party auth provider.
- State-changing API routes check the `Origin` header (or accept a
  `chrome-extension://` origin from the extension).

## 7. What is still your responsibility

- **Read each site's terms.** Some job boards forbid any automation, including
  form filling. Where that is the case, do not use the extension or CLI there.
  On LinkedIn in particular, the User Agreement restricts automated access;
  manual entry is the safe path.
- **Check every field before submitting.** Autofill is a typist, not a reviewer.
- **Keep answers accurate.** Salary, notice period, work authorization and
  relocation are stored verbatim; the tool never adjusts them.
- **Do not solve CAPTCHAs with it.** The tool has no CAPTCHA handling and no
  proxy rotation, and it should not be extended to add them.
- **Do not share the instance.** It is built for one person: one profile row,
  one passphrase, and no multi-tenant isolation.

## 8. Mapping at a glance

| Boundary | Enforced in | Verified by |
|---|---|---|
| LinkedIn never fetched | `lib/capture.ts`, `app/api/jobs/route.ts` | `tests/unit/capture.test.ts` |
| No submit / click / navigate | `extension/engine.js` | `tests/unit/engine.test.ts`, `tests/e2e/autofill.spec.ts` |
| Passwords and decoys untouched | `extension/engine.js` | both engine suites |
| Free text never auto-filled | `engine.js` (`MANUAL_KEYS`) | engine suites |
| One URL per CLI run | `cli/assist.mjs` | manual (`--all` is refused) |
| Server-side fill cap | `app/api/fill/route.ts` | `lib` logic; cap shown in Settings |
| No invented letter content | `lib/letters.ts` | `tests/unit/letters.test.ts` |
| Explainable scores | `lib/match.ts` | `tests/unit/match.test.ts` |
| Local-only storage | `lib/db.ts`, `.env` | export/wipe in Settings |
| Single-user auth | `lib/auth.ts`, `lib/rate-limit.ts` | `tests/unit/auth.test.ts` |
