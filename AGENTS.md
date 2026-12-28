# Working in this repository

Guide for coding agents and new contributors. `CLAUDE.md` and
`.github/copilot-instructions.md` point here, so keep this file current instead of copying it.

HashBin.org is a pay-to-publish, free-to-download content host. Content is addressed by
[256t](todo/master_plan.md#256t-specification-summary) CIDs. It runs on Cloudflare Workers,
Durable Objects and R2, with Clerk for sign-in. Users' money is kept by tally (`../tally`), the
ledger shared with devicebasedauth.org; `src/durable-objects/tally.js` meters every charge there.

## Start here

| Question | Answer lives in |
|----------|-----------------|
| What is done, what blocks launch, what's next? | [`TASKS.md`](TASKS.md) (the only source of truth for status; see Work tracking) |
| Design and decisions for an open item | `todo/<plan>.md`, linked from the item's task |
| Why something finished was built the way it was | `done/<plan>.md`; older implementation write-ups are in `done/history/` |
| How to operate, deploy or configure something | [`docs/README.md`](docs/README.md) |
| The public API | [`docs/API.md`](docs/API.md) and the route table `API_ROUTES` in `src/api-routes.js` |
| The protocol another server must follow | [`spec/protocol.md`](spec/protocol.md) and its vectors |

## Repository map

```
src/                     Main Worker (hashbin.org): API, cron jobs, Durable Objects
  index.js               Entry point: fetch handler, DO exports, BUNDLED_GIT_SHA
  api-routes.js          API_ROUTES table and its access-checking dispatcher
  scheduled-jobs.js      Cron jobs (spread into the default export)
  health.js              /health checks and /api/config
  api/                   One module per API area (content, oauth, payments, disputes, admin-*)
  auth/                  Authentication: middleware, scopes, OAuth, DPoP, admin, local auth
  durable-objects/       20 DO classes (bound in wrangler.toml), helpers, and typed RPC clients (clients/)
  providers/             The only code that touches Clerk (sign-in/) or R2 buckets (storage/)
  services/ utils/       Shared logic: billing (chargeUser), money, pricing, cost policy/monitoring, deletion, backups
  integration/           Multi-module tests
  vendor/                Third-party code copied in unchanged (devicebasedauth.org verifier and its replay-cache DO); refresh by copying, never edit
workers/
  256t-content/          256t.us download Worker (separate origin from sessions)
  run-origin/            hashbin.app hosted sandbox origin Worker
  shared/                Code shared by the two Workers
frontend/                Static site served by the main Worker; no build step
  js/ css/               Page scripts (ES modules imported by absolute path, e.g. /js/html.js)
  sdk/                   Browser SDK: hashbin.js is the latest; sdk/vX.Y.Z/ releases are immutable
  docs/                  Public docs pages (API, SDK, security notes, Textpad walkthroughs)
  tests/                 Playwright tests
packages/hashbin-sdk/    npm package template for the browser SDK (built from a release)
examples/                Textpad sample apps for Expo and Flutter; the alias guide's live pages and todo app
scripts/                 Test runners, report generators, operator CLIs, first-party app and AI host
                         deploy tools (see scripts/README.md)
tests/                   Browser acceptance for the ai.hashbin.page credential host
test-utils/              Clerk, Expo, alias, devicebasedauth.org and fake-tally fixtures for unit tests
todo/ done/              Plans: open and finished (see "Plans and status" below)
spec/                    Protocol spec and conformance vectors (upload, retention, Publish, aliases)
docs/                    Operator and developer guides; docs/business/ models costs and risks
docs/video-series/       Explainer video scripts, narration and Manim scenes
```

## Commands

Node 22+. Run `npm install` first.

| Command | Use it for | Needs |
|---------|-----------|-------|
| `npm run test:unit` | Unit tests (Vitest, `**/*.test.js` beside the code). **Run before every commit.** | nothing |
| `npx vitest run src/api/oauth.test.js` | One test file | nothing |
| `npm run lint` | ESLint over `src/`, `workers/`, `scripts/`, `frontend/js/`, `frontend/sdk/` plus `npm run check:quality`. Warnings fail it too, as does an unneeded `eslint-disable`. | nothing |
| `npm run check:file-sizes` | File size limits per type, with a ratchet for files already over them. Also runs in the pre-push hook, unit tests and CI. | nothing |
| `npm run check:quality` | Runs `check:duplication` (token clones ≥50 tokens, in `scripts/` and `frontend/js/` too), `check:boundaries` (layer imports + circular imports), `check:literals` (repeated numeric/unit constants), `check:complexity` (functions over a cyclomatic complexity of 25, in `scripts/` and `frontend/js/` too), against their ratchet baselines (`scripts/*-baseline.json`), and `check:dead-exports` (exports nothing imports; no baseline). Also runs in `lint`, the pre-push hook and CI. | nothing |
| `npm run dev:local` | Full local stack at `http://localhost:8787` with no Clerk or Cloudflare account | `.dev.vars` from `.dev.vars.example` |
| `npm run test:e2e` | Playwright browser tests | starts `dev:local` if needed |
| `npm run test:dom` | Opaque DOM sandbox and verified offline tests (Chromium, WebKit) | `npx playwright install chromium webkit` |
| `npm run test:hosted` | Hosted sandbox tests (Chromium, WebKit) | `npx playwright install chromium webkit` |
| `npm run test:funded:local` | Funded-download acceptance in two isolated local Workers | nothing |
| `npm run test:api` | Local API suites in `scripts/api-tests/` | `dev:local` running |
| `npm run test:conformance` | Protocol vectors in `spec/vectors/` against the local server | `dev:local` running |
| `npm run verify:production` | Strict production post-deploy checks for all three origins | deployed site; optional `EXPECTED_GIT_SHA` |
| `npm run status` | Tasks that can be worked on now (`tasklines next --limit 0`) | nothing |

Deployment CI (`.github/workflows/deploy.yml`) gates on the runtime audit, lint, file-size,
quality (duplication, boundaries, repeated literals), unit, local API, browser, hosted-sandbox,
DOM-sandbox and funded-download checks. Every push to `main` deploys production, the only environment.

Work directly on `main`: commit and push without asking, in small commits, once
`npm run test:unit` and `npm run lint` pass. There is one real user (the owner), and easy
iteration matters more than keeping the site up, so fix a broken deploy forward. Use a branch or
pull request only when the owner asks for one or a change needs their review first.

The first-party editors (`deploy-owned-apps.yml`, [docs](docs/owned-app-hosting.md)) and
the AI credential host (`deploy-ai-host.yml`, [docs](docs/ai-host.md)) deploy only when the
owner dispatches their workflows.

In local mode, authenticate API calls with `Authorization: LocalDev <user_id>`. Money lives in
a local tally (`npm run dev:local` in `../tally`, port 8790): new local users start with $10.00
there, and `POST /api/balance/dev-deposit` adds more
([docs/local-development.md](docs/local-development.md)).

## Conventions

- **JavaScript:** ES modules, async/await, JSDoc on exported functions. Files are kebab-case,
  classes PascalCase. Match the comment density of the file you're editing: comments explain
  *why*, not what.
- **Tests sit beside the code** as `name.test.js` and use Vitest globals. Durable Objects are
  tested by constructing the class with an in-memory storage stub. Copy the pattern from a
  neighboring test rather than inventing one.
- **Every API route declares its access** in `API_ROUTES` (`src/api-routes.js`): `PUBLIC`, `SESSION`,
  `ADMIN_SESSION`, or the scope(s) a delegated credential needs (`src/auth/scopes.js`). The
  dispatcher enforces it, and a test fails for any route without a valid declaration. A new
  scope needs an entry in `USER_SCOPES` or `ADMIN_SCOPES`. After changing `API_ROUTES`, run
  `node scripts/docs/generate-api-route-index.mjs` to refresh the route index in `docs/API.md`.
- **Durable Object clients:** Call Durable Objects only through their typed clients in
  `src/durable-objects/clients/` (`userProfile`, `contentMetadata`, `paymentRecord`, etc.). Never
  call `idFromName()` / `.get()` or construct internal DO URLs outside `src/durable-objects/clients/`
  (enforced by ESLint). A new Durable Object needs its class exported from `src/index.js`, a
  client module in `src/durable-objects/clients/`, a binding and a migration in `wrangler.toml`,
  and the same binding in `wrangler.local.toml` (`src/wrangler-bindings.test.js` checks the first
  and last). It answers requests from a route table with `dispatch()`
  (`src/durable-objects/router.js`), not a chain of `if`s.
- **Billing and profile provisioning:** Use `chargeUser()` and `ensureUserProfile()` in
  `src/services/billing.js` for balance debits, deferred refunds/transaction records, and
  first-login (`profileExists === false`) profile creation. Never add a local copy.
- **Outside providers** (Clerk, R2) are reached only through `src/providers/`: `sessionProvider()`
  for sign-in, `contentStore(env)` and `backupStore(env)` for objects. Both ESLint and
  `src/providers/providers.test.js` fail on a direct `@clerk/backend` import, `CLERK_*` key or
  `env.*_BUCKET` elsewhere.
- **JSON responses and errors:** Errors are JSON `{ error, ... }` with the right HTTP status. Use
  `jsonResponse`, `jsonNoStore`, `jsonPrivate`, and `jsonError` from `src/api/conventions.js` (or
  `Response.json`). Never write `new Response(JSON.stringify(...))` or define a local `json()`
  response helper (enforced by ESLint).
- **Frontend:** no framework, no bundler. Escape anything dynamic before it reaches
  `innerHTML` with `escapeHtml` from `/js/html.js`, or build nodes with `textContent`. Link
  new public pages from `frontend/sitemap.html`.
- **Money** is integer micro-dollars (µ$) for prices (PRINCIPLES.md §4.1.1). Action prices are
  generated by `src/pricing/` from the cost rates and safety limits in `src/utils/cost-policy.js`:
  charge `PRICE_MICRODOLLARS.<sku>` (debit with `amount_microdollars`), never a copied constant, and
  add a new paid action as a SKU in `src/pricing/skus.js` (then `npm run prices`). An upload or
  extension costs `calculateRetentionMicrodollars()` (`src/utils/pricing.js`): a flat part with 100
  included downloads plus storage by GB-month, both generated, with no minimum. Alias prices are
  owner-set there and checked by the generator. Debit and refund with `amount_microdollars`. API
  replies give `cost_cents` in whole cents, rounded up, for older clients (`priceFields()`). Balances live in tally (µ$); records keep `*_cents`
  (possibly fractional) with `amount_microdollars` beside it on new writes. Don't duplicate either.
  Import `MICRO_PER_CENT`, `centsToMicrodollars`, and `microdollarsToCents` from
  `src/utils/money.js` — never define a local cent constant or bare `10_000` conversion (enforced
  by ESLint).
- **File sizes** have per-type limits (source code 32 KiB, HTML/CSS 64 KiB, prose 48 KiB,
  raster images 256 KiB, and 64 KiB for `frontend/sdk/hashbin.js`, which must stay one
  SRI-pinned file; the full list is `RULES` in `scripts/check-file-sizes.mjs`). When a file
  outgrows its limit, split it. `scripts/file-size-baseline.json` is empty; it only grandfathers
  files when a new or tighter rule arrives (`--write-baseline`), and those may not grow. After
  shrinking one, run `npm run check:file-sizes -- --update-baseline`. Never raise or add
  baseline entries to make a check pass. `npm install` enables the pre-push hook in `.githooks/`, which also rejects big files
  committed and deleted again before the push.
- **Quality ratchets (`npm run check:quality`):** `scripts/check-duplication.mjs`,
  `scripts/check-boundaries.mjs`, and `scripts/check-literals.mjs` guard `src/` and `workers/` (duplication
  also `frontend/js/`, `scripts/` and `spec/`)
  with no-growth baselines (`scripts/{duplication,boundaries,literals}-baseline.json`). Baselines
  only ever move down: after removing a clone, cycle, or repeated constant, tighten the matching
  baseline with `npm run check:<name> -- --update-baseline`. Never raise or add baseline entries.
  `scripts/check-complexity.mjs` holds functions in those and `frontend/js/`, `scripts/` and `spec/` to a
  complexity of 25, with `scripts/complexity-baseline.json` for the ones that were over it.
  `scripts/check-dead-exports.mjs` also covers `scripts/` and `frontend/js/`: don't `export` what
  only its own file uses, and delete what nothing uses.
- **Secrets** never go in the repo. Worker secrets are listed in the comment block in
  `wrangler.toml` and pushed by the deploy workflow from GitHub secrets.

## Generated and immutable files

- `frontend/sdk/vX.Y.Z/` is a published SDK release, pinned by apps through SRI. Never edit it.
  Change `frontend/sdk/hashbin.js` (and `hashbin-cache.js`), then cut a new version with
  `node scripts/release-browser-sdk.mjs vX.Y.Z`, then add the version to `src/app-safety.js`,
  `src/browser-sdk-release.test.js`, an immutable cache rule in `frontend/_headers` and
  `frontend/docs/sdk.html`. `npm run build:npm-sdk` builds the `hashbin-sdk` npm package from
  the newest release into `dist/npm/hashbin-sdk/` (template in `packages/hashbin-sdk/`); the
  owner publishes it.
- `frontend/docs/textpad*.html` are generated from `scripts/docs/*.template.html`. After
  changing a template or a Textpad app, run `python3 scripts/docs/generate-textpad-docs.py`;
  `src/docs-textpad*.test.js` fails if they drift.
- The route index in `docs/API.md` (between the `GENERATED ROUTE INDEX` markers) is generated
  from `API_ROUTES` by `node scripts/docs/generate-api-route-index.mjs`;
  `src/docs-api-routes.test.js` fails if it drifts.
- `spec/vectors/*.json` are the protocol's conformance tests. Change one only with
  `spec/protocol.md` and the code, in the same commit.
- `docs/video-series/narration/*.txt` is generated from `episodes/` by
  `docs/video-series/tools/extract_narration.py`.
- `build-reports/` and `test-results/` are local output and are gitignored.

## Work tracking

Work is tracked in [TASKS.md](TASKS.md), a
[Tasklines](https://github.com/curtcox/todo/blob/82743030a7407ae35a89abcde853a261e8251a09134b2a2c74a07f55ff42eede/docs/formats/tasklines.md) list:
the only source of truth for what is done, what blocks launch and what's next. Tasks keep the
stable IDs STATUS.md gave them (`L…` launch blockers, `S…` soon after launch, `B…` backlog) as
names: `^L19`. Run the command line as `npx tasklines` (below as `tl`). Use it instead of
editing the list by hand when it can make the change: its edits are read back and refused if
anything else would change.

1. At the start, `tl next --who claude` lists what you can do (a hook prints it).
   `tl show REF` explains a task.
2. Before working on a listed task, claim it: `tl start REF --who claude`. Commit the claim
   on its own.
3. Add a note for the next session only when there is something it needs:
   `tl note REF "…"`, one line.
4. Finish with evidence, in the commit with the work: `tl done REF --note "…"`. Or give
   it back with a reason: `tl release REF --who claude --note "…"`. Name the task's ID in
   commits and pull requests (`L19: add NCII report type`).
5. New work found along the way: `tl add "Title" [fields]`, with `after:` or `needs:` if it
   waits on something. Don't start it unless asked.

- Use `tl archive --all` to move finished tasks to [TASKS-done.md](TASKS-done.md).
  Tasklines keeps finished tasks in the active list while open tasks depend on them.
- When the owner answers a decision task in a session, tick it and quote the answer. "Not now"
  is an answer too: `tl defer REF --until DATE`, or `--after NAME` for what it waits for.
- `[/]` means someone is working on it now. When work stops, release it and say what is left.
- Put notes in single quotes, or the shell replaces `$` and backquotes.
- Never tick a task assigned to someone else, or tagged `#external`; add a note instead.
  Tasks needing dashboards, credentials or legal decisions are `who:curt`: prepare everything
  that can be prepared in code, then say what's left for them.
- Never use `--force` to get past a refusal without saying why in a note.
- Steps within one session stay in the session's own todo list, not here.
- Never put secrets in the list. Name what is needed: `needs:"npm token"`.
- CI runs `tl check --strict`, so the list must stay free of warnings.
- `todo/<plan>.md` files hold the design and are written to be picked up cold: each lists its
  remaining steps and what "done" looks like; their tasks link to them. When a plan is fully
  done, `git mv` it to `done/`, fix links to it, and tick its task in the same commit.

## Things that are easy to get wrong

- Downloads are served by the **256t.us Worker** (`workers/256t-content/`), not by
  `handleDownloadContent` in the main Worker, which only answers in local development.
  Download behavior changes belong in the content Worker.
- Same bytes mean the same CID. Re-uploading existing content is charged as an extension.
- Rate-limit counters in `src/auth/middleware.js` are per-isolate memory (best-effort).
  Download cost is bounded by the prepaid allowances in `docs/cost-safety.md`.
- `/` and other pages are the static frontend; only `/api/*`, `/oauth/*`, `/health`, `/mcp`, `/v1/prices`, `/v1/books` and
  `/.well-known/oauth-protected-resource[/mcp]`, `/.well-known/jwks.json` and `/.well-known/devicebasedauth.json` reach `API_ROUTES`. Unknown page paths redirect home, unknown API paths are JSON 404s.
- Production sign-in offers Google and GitHub through Clerk (`todo/clerk_remaining.md` CL3), or
  devicebasedauth.org alone (`src/api/dba-signin.js`); `hbs_` bearer tokens are HashBin's own
  sign-in sessions (`src/auth/sign-in-sessions.js`). Each account can turn any of them off.
- `frontend/js/auth-loader.js` uses a DBA sign-in session (`dba-signin.js`) first, then restores a
  DBA browser device, before loading Clerk. Page API calls
  use `authenticatedFetch` from `utils.js` (or `authFetch` from `auth-loader.js`) so device requests
  get a fresh URL/method-bound proof and nonce/gate retries. Raw `getAuthHeaders()` without a
  method and URL returns no headers for devices; never treat a device credential as a bearer
  session. `frontend/js/auth.js` initializes Clerk once; its `getSessionToken()` waits for it.
- `frontend/js/dba-sdk.js` is pinned, minified third-party code; regenerate with
  `node scripts/vendor-dba-sdk.mjs`, never edit it. `src/browser-dba-sdk.test.js` checks its hash.
- `frontend/js/subetha-reports.js` is SubEtha's report client, copied unmodified; `src/problem-reports.test.js`
  checks its hash. What a report may hold is in [docs/problem-reports.md](docs/problem-reports.md): a new page or
  API route needs its fixed words in `WORDS` (`frontend/js/problem-reports.js`), and a test says which are missing.

## Ecosystem principles

This repository is part of the 256t ecosystem and follows
[PRINCIPLES.md](https://github.com/curtcox/Tools-for-pages-with-state-in-URL-fragments/blob/main/PRINCIPLES.md).
Where these instructions and the principles disagree, the principles win unless a deviation below
says otherwise. Do not add an undeclared deviation: if a task needs one, ask the owner, and record
it here once approved (PRINCIPLES.md §13).

### Deviations

From the first audit against the default branch on 2026-12-09. Each entry is backed by evidence in
this repository; rules not yet checked are listed separately. Remove an entry when it is fixed.

- **§4.2.3a** Alias prices are set by the owner in src/utils/pricing.js, not generated from costs;
  the generator checks personal aliases stay in band and lists the two alias deterrents. Charges
  and new records are in µ$. Approved by the owner 2026-12-14 (done/micro_storage.md); no change
  planned. Storage left this deviation on 2026-12-25 (`^upload-price`).
- **§4.3.1** Cloudflare billing notifications are not configured (task S21 in TASKS.md, "There is no hard
  spending cap"), while sign-up is open to any Google or GitHub account. Plan: configure
  notifications, or gate sign-up until they exist. Task: `^S21`.
- **§4.3.5** There are no records of quarterly price reviews. The books they review are published
  at `GET /v1/books` and /books.html. Plan: add dated review records under docs/business/,
  including the reserve held. Task: `^review-log`.

Not yet audited: §3.3.4, §4.1.3, §4.1.7, §4.3.2, §8.3.3, §8.3.4, §10.2, §11.
