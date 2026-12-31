# HashBin.org: work: archive

Finished tasks moved from [TASKS.md](TASKS.md) by `tasklines archive`. Their names are not reused there.

## Launch blockers

- [x] Stripe live mode ^L2
  Superseded by L24: HashBin takes no card payments since money moved to tally (2026-12-09).
  Remove the Stripe secrets and webhook endpoint once L24 is live.
- [x] Health check flags missing payment configuration ^L3
  `/health` → `checks.tally` (TALLY_KEY and a way to reach tally); `checks.stripe` is gone with Stripe.
- [x] `256t.us` DNS, TLS, and content worker live ^L4
  `https://256t.us` is served by the content Worker on Workers custom domains (DNS record and certificate created on deploy).
- [x] Public UI for reporting content (dispute submission + open disputes list) ^L8
  `/disputes/submit.html`, `/disputes/index.html`, `/disputes/view.html?cid=`, a dispute notice and "Report this content" link on `/info.html`, links from the FAQ, footer and sitemap; `/public-records.html` lists deletion records. 256t.us returns 451 for disputed and 404 for deleted content.
- [x] Upload size limit matches reality ^L9
  **Decision: cap at 90 MB.** Enforced server-side (`src/utils/upload-limits.js`, 413 before buffering), in the upload UI and docs, and published as `max_upload_bytes` in `/api/config`.
  Larger files are B6.
  L11 should include an upload near 90 MB.
- [x] Metadata backups: daily snapshots ^L10
  **Decision: nightly snapshots (RPO 24h).** `BackupIndex` and the 02:00 UTC cron snapshot every stateful Durable Object to `hashbin-backups-prod`, keeping 30 runs; admin API and `scripts/backup/restore-snapshot.mjs` restore.
  Stale or failed runs raise a critical alert.
  Runbook: `docs/backup-and-restore.md`.
  **Ops:** record production evidence of a completed run with `failed: 0` (`todo/deployment_checklist.md`).
- [x] Extend retention from the dashboard ^L13
  Extend Retention card on `/dashboard/uploads/{cid}`: quote from `/api/payments/calculate`, confirmation, then `POST /api/content/{cid}/extend`.
- [x] No known vulnerabilities in runtime dependencies ^L14
  `npm audit --omit=dev` reports zero vulnerabilities and gates deployment.
- [x] Content deletion and dispute moderation work in production ^L15
  `DELETE /api/content/{cid}` and the admin dispute API work in production.
  Admin endpoints take the `ADMIN_USER_ID` session or a scoped `hba_` admin key.
  Runbook: `docs/ADMIN_SYSTEM.md` → Content Moderation.
- [x] Upload and supplier detail pages reachable from their lists ^L16
  The Worker serves `/dashboard/uploads/{cid}` and `/dashboard/suppliers/{id}` from their `detail.html` pages without losing the ID.
- [x] Pricing consistent across code, UI, and docs ^L17
  **Decision: no minimum charge; cost rounds up to the next cent** (master plan Decision #16).
- [x] Signed-in pages that call the API at load work with Clerk ^L18
  `frontend/js/auth.js` initializes Clerk once and `getSessionToken()` waits for it, so pages that call the API on load work.
- [x] Card fee on deposits: clear, accurate wording ^L20
  Superseded by L24: tally takes card payments and shows its fee; HashBin's pages and Terms §3 point there.

## Backlog

- [-] Peer-to-peer balance transfer ^B5 needs:decide who:curt
  `todo/balance_transfer.md` — undecided whether it should exist
  Owner 2026-12-16 (asked in session): not in HashBin; noted in tally as ^balance-transfers
- [x] One client module per Durable Object; callers stop building internal URLs ^B26 who:claude done:2026-12-21
  76 files call env.<DO>.idFromName/get directly (USER_PROFILES ~60 sites in 38 files) with hand-written 'http://internal/...' paths; start with USER_PROFILES, one DO at a time
  Added 19 typed DO client modules + rpc.js under src/durable-objects/clients/ and migrated all callers across src/; 0 direct DO idFromName/fetch calls remain outside clients; 174/174 unit test files pass
- [x] One chargeUser() for profile creation, debit and transaction record ^B27 after:B26 who:claude done:2026-12-21
  balance/debit is called from 11 files and first-login profile creation (profileExists === false) is repeated in 3
  Added src/services/billing.js (ensureUserProfile, chargeUser with refund/recordTransaction) and migrated 13 API callers; 175/175 unit test files pass
- [x] One shared JSON response helper; no local json() copies ^B28 who:claude done:2026-12-21
  155 raw new Response(JSON.stringify(...)) and ~27 local json/jsonResponse helpers (14 identical); put it in src/api/conventions.js
  Shared jsonResponse/jsonNoStore/jsonPrivate/jsonError in src/api/conventions.js; removed all local copies and replaced all 384 raw new Response(JSON.stringify(...)) calls across src/; 173 test files (1566 tests) and lint pass
- [x] One MICRO_PER_CENT constant imported everywhere ^B29 who:claude done:2026-12-21
  10,000 µ$/cent defined 5 times (tally.js, pricing.js twice, skus.js, conventions.js) plus 12 bare 10_000 conversions
  Single MICRO_PER_CENT (and centsToMicrodollars/microdollarsToCents) in src/utils/money.js; replaced all 5 local definitions and 12 bare 10_000 conversions; 173 test files (1565 tests) and lint pass
- [x] ESLint boundary rules: DO access only via clients, no raw JSON responses, no local cent constants ^B30 after:B26,B28,B29 who:claude done:2026-12-21
  Replaces grep-style tests with no-restricted-syntax/no-restricted-imports so bypasses fail in the editor and CI
  Added ESLint no-restricted-syntax/no-restricted-imports boundary rules in .eslintrc.cjs for DO clients, JSON helpers, money constants, and Clerk/R2 providers, plus src/eslint-boundaries.test.js; 0 errors, 176/176 test files pass
- [x] AGENTS.md: use the DO clients, chargeUser and response helper; never add a local copy ^B31 after:B26,B27,B28 who:claude done:2026-12-21
  Documented DO clients, chargeUser/ensureUserProfile, shared JSON helpers, MICRO_PER_CENT, and ESLint boundary rules in AGENTS.md
- [x] Find and add tools that flag duplication and boundary bypasses in CI and release ^B32 done:2026-12-21
  B26-B31 were found by hand; pick tools that would have caught them, run them in deploy.yml and the pre-push hook with a ratchet baseline like check:file-sizes
  - [x] Evaluate copy-paste detection (e.g. jscpd) over src/ and workers/ ^B32-dupes who:claude done:2026-12-21
    Should flag the 14 identical json() helpers and the repeated debit/profile-create flows (B27, B28)
    Added zero-dep espree token-clone detector scripts/check-duplication.mjs with ratchet baseline (57 grandfathered clones >= 50 tokens)
  - [x] Evaluate module-boundary checking (e.g. dependency-cruiser or eslint-plugin-boundaries) ^B32-boundaries who:claude done:2026-12-21
    Should flag DO namespace access outside client modules (B26) and keep src/providers/ rules declarative instead of grep tests
    Added declarative layer-boundary + madge cycle checker scripts/check-boundaries.mjs with ratchet baseline (0 layer violations, 3 grandfathered cycles)
  - [x] Evaluate a repeated-literal check for money and unit constants ^B32-literals who:claude done:2026-12-21
    Should flag 10_000 µ$/cent defined 5 times (B29); eslint no-magic-numbers with an allowlist, or a small script
    Added espree repeated numeric/unit constant checker scripts/check-literals.mjs with ratchet baseline (18 grandfathered entries)
  - [x] Wire the chosen tools into lint, the pre-push hook and deploy.yml with a no-growth baseline ^B32-wire after:B32-dupes,B32-boundaries,B32-literals who:claude done:2026-12-21
    Baseline may only shrink, as scripts/file-size-baseline.json; document the commands in AGENTS.md
    Wired check:quality (duplication, boundaries, literals) into npm run lint, .githooks/pre-push, .github/workflows/deploy.yml, and AGENTS.md; 180/180 unit test files pass
  Completed all four B32 parts with zero new dependencies and ratcheted baselines
- [x] Create or link the account from a terminal, with the owner's approval at DBA ^dba-account-terminal needs:js,docs,tests,decide who:claude done:2026-12-21
  An owner who works from a terminal or an agent can do almost everything with a DBA device credential and `hashbin:account` step-up, but only once a HashBin account is linked: `POST /api/auth/dba/signin/start` and the DBA link both end in a browser OIDC redirect, until then credentials get `account_not_linked`, and DBA's shared balances answer with the link address. Proposal: let a `hashbin:account` credential from an unlinked DBA account create its `dba_<account>` account, or link it, through the same online step-up DBA already answers for account routes; or offer a device-code start for a CLI. docs/devicebasedauth.md, "Accounts without Clerk". needs:decide because it lets an account begin without a browser sign-in.
  Curt approved the signed terminal loopback flow for production on 2026-12-21. It preserves DBA owner approval and existing HashBin account authentication.
  Added the signed IPv4 loopback handoff and a Node helper for OIDC sign-in and linking. Tests cover both paths, tamper refusal and account-session checks.
- [x] Break the 3 circular imports in scripts/boundaries-baseline.json ^B33 who:claude needs:js done:2026-12-21
  Empty scripts/boundaries-baseline.json: circle-binding cycle, auth/middleware<->auth/utils cycle, and dispute-messages<->dispute-record cycle.
  Broke all 3 circular imports (circleProfile/readCircle in auth/circle-binding.js, AUTH_ERROR_CODES in auth/utils.js, NCII_CLAIM_TYPE in durable-objects/dispute-messages.js); scripts/boundaries-baseline.json is now empty (3 -> 0); 180/180 test files and lint pass.
- [x] Work down repeated constants in scripts/literals-baseline.json ^B34 who:claude needs:js done:2026-12-21
  Deduplicate repeated numeric/unit constants (DAY_MS, INLINE_CONTENT_THRESHOLD, etc.) and tighten scripts/literals-baseline.json to empty.
  Added src/utils/units.js, exported shared INLINE_CONTENT_THRESHOLD/REASON_MAX/RENEW_WITHIN_S/MINIMUM_MTBR_MS/SORT_WINDOW, removed dead ROLLING_WINDOW_SIZE, grouped unit literals by family in check-literals.mjs; scripts/literals-baseline.json is now empty (18 -> 0); 180/180 test files and lint pass.
- [x] Work down code duplication ratchet in scripts/duplication-baseline.json ^B35 who:claude needs:js done:2026-12-21
  Deduplicate the 57 grandfathered token clones (>= 50 tokens) across src/ and workers/ and tighten scripts/duplication-baseline.json.
  Eliminated all 57 grandfathered token clones (57 -> 0) across DO base class, suppliers, step-keys/imports/publish-steps, user-profile/content/dispute/alias DOs, crypto/webhooks/auth/scopes/analytics/content-worker; scripts/duplication-baseline.json is now empty; 180/180 test files and lint pass.
- [x] "Report a problem": send a diagnostic log through SubEtha ^diagnostics needs:tests who:claude after:diag-ready done:2026-12-23
  Owner decisions 2026-12-22. An app sends a log only when the person agrees: they press "Report a problem", or accept the offer made after an error. They see exactly what will be sent first. Tokens, keys and message contents are always removed. Reports are encrypted on the sender's device; only the topic's owner, and agents the owner gives a read-only key, can read them. Everyone can report, signed in or not. An unpaid user can send 5 reports an hour and 20 a day from one device; a report sent in parts counts once.
  Use SubEtha's diagnostics client, with this app's topic in its configuration (none in a fork until its owner sets one), and record this app's own steps and errors. Cover sign-in, uploads, publishing approvals and payment errors. Never record content that isn't published. Test that reporting works signed out, that planted secrets are removed, and that nothing is sent without agreement. Disclose it where the app says what it sends.
  Claimed with --force: SubEtha's client is on its main and live (see ^diag-ready), which is what this waited for
  Done 2026-12-23: SubEtha's client (fda618b) is vendored and pinned; pages with the header and /publish record steps, requests and errors, and show a button and an offer, all off without PROBLEM_REPORTS. Tests plant amounts, card details, keys, file names, unpublished content and its CID and open the sealed report (frontend/js/problem-reports.test.js, and in a browser frontend/tests/problem-reports.spec.js). docs/problem-reports.md. The server-drawn /oauth/authorize page has no button. The owner still has to make the topic with 'subetha reports init @you/hashbin-reports' and put its line in the repository variable HASHBIN_PROBLEM_REPORTS
- [x] Dedicated page for a developer's apps, with search, sorting and filters ^B16 needs:review who:curt done:2026-12-31
  `/developers/apps` lists every app with search, sorting and filters kept in the URL, and expands a row for edit, hosted sandbox, safety check and delete; `/developers` keeps registration, counts and the five latest apps.
  **Left:** a look with real apps.
  Owner 2026-12-31 (asked in session): close the small device checks and say in the docs what has not been tried on real hardware. A bug report reopens it. Built; the look with real apps was not done.
- [x] Deploy the -2026-12 AI host entries and move editors to them before 2027-01-14 ^ai-host-models-2027-deploy who:claude after:ai-host-models-2027 due:2027-01-13 done:2026-12-31
  Dispatch `deploy-ai-host.yml`, verify per `docs/ai-host.md`, then point each editor at its new entry path and the new model refs. Consider a kit release that sends `reasoning_effort` (the GPT-6 models reason by default).
  - [x] Publish Notebook Online at notebook.hashbin.page ^notebook-deploy who:claude after:ai-host-models-2027 done:2026-12-31
    Dispatch deploy-ai-host.yml first (it also publishes the -2026-12 entries), then deploy-owned-apps.yml with app=notebook, then run node scripts/verify-owned-apps.mjs.
    Owner 2026-12-31 (asked in session): agents may do this, production steps included. Limits: at most $25 in total across all repositories, from credit already there; never add money; no test that trips the emergency brake; the owner approves sign-ins. Hand back what only the owner can do.
    Published 2026-12-31 (deploy-owned-apps run 53050572911); scripts/verify-owned-apps.mjs passes for all 17 apps.
  Owner 2026-12-31 (asked in session): agents may do this, production steps included. Limits: at most $25 in total across all repositories, from credit already there; never add money; no test that trips the emergency brake; the owner approves sign-ins. Hand back what only the owner can do.
  GitHub asks the owner to approve the ai-host-production deployment. The old models retire 2027-01-14.
  Done 2026-12-31: deploy-ai-host run 53006285600, every published file matches its hash in release.json, and the 12 hashbin.page editors serve openai:gpt-6-luna from the -2026-12 entries. No paid model call was made. GPTScript still points at /v0.4.0/, which admits only python.hashbin.page: ^ai-host-gptscript. Reasoning tokens count against the kit default of 2048 output tokens: ^ai-kit-reasoning.
- [x] Tech debt round 2: things the ratchets do not measure ^debt2 who:claude needs:js,tests done:2026-12-25
  - [x] Replace the grep-based shell checks with Vitest; npm test runs what CI runs ^B36 who:claude needs:js,tests done:2026-12-25
    Three of the seven fail since B26-B34 moved the code they grep for; none run in CI except auth-gate, grep-patterns and git-sha. Coverage collection calls npm test, so it breaks too.
    Nine shell checks and test-reporter.sh are gone; new Vitest tests cover suppliers, git SHA injection and signed-in pages, which found that IPv6 loopback and private supplier addresses were accepted (fixed). npm test is the unit suite. The build report's unit-test page now covers every Vitest test, and coverage uses Vitest's V8 provider: c8 reported 0%, it is 84% of lines.
  - [x] Remove dead exports and flag new ones in check:quality ^B37 who:claude needs:js done:2026-12-25
    check:dead-exports (scripts/check-dead-exports.mjs) runs in check:quality, lint, the pre-push hook and CI, with no baseline: 166 exports nothing imports were un-exported, and the 18 of them nothing used at all were deleted
  - [x] Lint at zero warnings, and fail on new ones ^B38 who:claude needs:js done:2026-12-25
    npm run lint fails on any warning and on unneeded eslint-disable comments. 297 warnings are gone: 204 were the file-path rule in command-line tools and tests, now off there and an error in Worker code; the param and property description rules are off, like their returns twin; the rest were fixed.
  - [x] Admin statistics report only counters something writes ^B39 who:claude needs:js done:2026-12-25
    total_users, total_api_keys, total_disputes, total_deposits, active_* and others are never written, so /admin always shows 0 for them
    The admin API reports only uploads, downloads and revenue by type; the user, deposit, dispute and key counters, /api/admin/stats/users, the placeholder exports, the no-op nightly snapshot and the deposit alert are gone. Extensions and bandwidth purchases were missing from revenue and /v1/books and are now counted; the one-export-a-minute limit never applied and now does. 17 new tests.
  - [x] Run the duplication check over frontend/js and scripts too ^B40 who:claude needs:js done:2026-12-25
    The check now covers frontend/js, scripts and spec, and no longer skips files with a #! line or import attributes. All 21 clones it found are gone, not grandfathered: pages and Workers compute CIDs from one module (frontend/js/cid256t.js), and the check scripts share their command line. A new browser test hashes a file over 1 MiB in the Web Worker.
  - [x] Remove the two stub Durable Objects, ContestRecord and MessageThread ^B41 who:claude needs:js done:2026-12-25
    Needs a deleted_classes migration in production, which can't be undone; both classes only answer a fixed string and store nothing
    Owner 2026-12-25 (asked in session): delete them
    Classes, bindings and /health probes removed; migration v16 deletes both classes. src/wrangler-bindings.test.js now checks the migrations against the exported classes
  - [x] Count the small per-action fees as revenue in the statistics, cost monitor and published books ^B42 needs:js who:claude done:2026-12-25
    Fees charged through chargeUser (Publish steps, imports, living documents, provenance, dispute messages, summaries) and site events never reach PlatformStats, so /v1/books understates revenue by them. Recording each one adds a DO request and about 5 row writes to its cost, which would raise those generated prices slightly (src/pricing/skus.js): the owner decides whether to accept that or batch them (for example through the UserProfile outbox).
    Fees add up on the UserProfile, which each debit writes anyway, and are reported through its outbox from one cent, so no price changes (checked against src/pricing) and no owner decision was needed. Under a cent per account can be waiting at any time. Shown as action_fees in /api/admin/stats/financial.
  B36-B42 are done. New checks: dead exports, lint at zero warnings, duplication over scripts and pages, Durable Object migrations against exported classes.
- [x] Tech debt round 3: complex functions, dead endpoints and outdated tools ^debt3 who:claude needs:js,tests done:2026-12-25
  - [x] Ratchet function complexity in check:quality ^B43 who:claude needs:js done:2026-12-25
    51 functions are over a cyclomatic complexity of 25, the worst at 155; only the build report looks, and nothing stops it growing. Grandfather them in scripts/complexity-baseline.json, which only moves down.
    scripts/check-complexity.mjs runs in check:quality, lint, the pre-push hook and CI at a limit of 25; 52 functions are grandfathered in scripts/complexity-baseline.json
  - [x] Durable Objects route requests from a table, not a chain of ifs ^B44 who:claude needs:js done:2026-12-25
    UserProfile.handleRequest is 242 lines at complexity 155; ContentMetadata, ApplicationRegistry, InfrastructureCost and others do the same.
    src/durable-objects/router.js: a route table and dispatch() for 12 classes; UserProfile's routes are in user-profile-routes.js. Six functions left the complexity baseline (52 to 46), and all 16 local API suites pass
  - [x] Split the other functions over complexity 50 ^B45 who:claude needs:js done:2026-12-25
    After B44: AliasRecord.perform (106), handleDownloadBudget (91), handlePersonalAliases (89), handleUploadContent (79), moveAccount (52), recordSnapshot (51).
    Six functions split (alias-change.js, personal aliases, download budget, upload, account move, cost snapshot); baseline 46 to 40, none over 50. Fixed on the way: a refused budget request that was the first of a month repaid the download float each time
  - [x] Remove endpoints that can only answer 501 ^B46 who:claude needs:js done:2026-12-25
    POST /api/auth/callback, POST /api/auth/link and GET /api/disputes/{id} were never implemented but are in the API docs, OpenAPI and MCP coverage.
    The three routes, handlers, docs and shell checks are gone; the paths now answer the ordinary 404. Dispute details come from GET /api/content/{cid}/disputes
  - [x] Move ESLint 8 (end of life) to a supported version with flat config ^B47 who:claude needs:js done:2026-12-25
    eslint-plugin-node is abandoned: replace it with eslint-plugin-n or drop it. ESLint 8 also can't parse import attributes, so two files go unchecked.
    ESLint 10 with flat config (eslint.config.mjs); complexity now counted by scripts/check-complexity.mjs itself, so upgrades cannot move the ratchet; run-origin and app-safety are linted now
  - [x] Local development runs the same Workers runtime behaviour as production ^B48 who:claude needs:js done:2026-12-25
    wrangler.local.toml has compatibility_date 2024-01-01 and production 2024-12-01, so local and CI acceptance miss nodejs_compat v2 among others. Add a test that they match.
    wrangler.local.toml has production's compatibility_date, and src/wrangler-bindings.test.js holds each Worker's local date and flags to its production ones. API, browser and funded suites pass on it
  - [x] Remove CSS nothing uses ^B49 who:claude needs:js done:2026-12-25
    About 31 class selectors in frontend/css match nothing in the pages or scripts.
    17 selectors removed from six files; classes built from a value (file-, status-, developers-badge-, spinner-) are in use and stay
  B43-B49 done

## Soon after launch

- [x] Cloudflare usage-based billing notifications ^S21 needs:ops who:curt #external done:2026-12-31
  Check the account's eligibility for Workers/R2/DO usage notifications before configuring thresholds (Cloudflare lists them for Professional-or-higher pay-as-you-go accounts).
  Record any gap and the owner's monitoring or plan decision.
  There is no hard spending cap.
  `todo/cost_safety_cloudflare.md` CF6
  §4.3.1 (AGENTS.md, Deviations): until notifications exist, gate sign-up (L23).
  Owner 2026-12-31 (asked in session): send urgent service alerts to one private SubEtha topic that notifies the owner's phone. Agents may set it up, with the owner approving the topic and token at devicebasedauth.org and confirming one test alert on the owner's phone. The account-wide Cloudflare alert ($10 of usage, by email) and three R2 alerts were seen enabled 2026-12-13 (tally docs/LOSS_MONITORING.md); receiving an email was not tested. An agent should bring the 4.3.1 deviation in AGENTS.md up to date.

## Ecosystem principles

- [x] Sell an upload without the 100 included downloads ^bare-upload needs:js,docs who:claude done:2026-12-25
  Owner 2026-12-25 (asked in session): add it; cronly stores definitions with it (cronly todo/hashbin_storage.md). include_downloads=false on POST /api/content, 76 µ$ plus storage. Downloads then need bandwidth bought for the file, or a requester who pays.
  include_downloads=false on POST /api/content and in /api/payments/calculate; SKU upload_without_downloads, 76 µ$ plus storage (docs/business/prices.md). Uploads in parts, operations, /extend and publishing keep the downloads.
- [x] Set the DBA_DOMAIN_PROOF_KEY deploy secret (random base64url, 32-128 chars, one per environment) ^domain-proof-secret who:curt needs:secrets,ops after:dba-domain-proof done:2026-12-31
  Owner 2026-12-31 (asked in session): tick it. DBA_DOMAIN_PROOF_KEY has been in the production GitHub secrets since 2026-12-18.
- [x] Price uploads like the other 256t services and remove the 1¢ minimum ^upload-price needs:js,docs who:claude done:2026-12-25
  Owner 2026-12-25 (asked in session): bring pricing in line with the other 256t services and end the 1¢ minimum per upload or extension (STORAGE_MINIMUM_MICRODOLLARS). Replaces the 2026-12-14 decision in done/micro_storage.md.
  Charge the generated price (§4.2.3a): a per-upload part plus storage by size and month. UPLOAD_COST_DOLLARS is 45.4 µ$, so its floor is 74 µ$; most of today's 6,133 µ$ minimum cost is the 4,909 downloads downloadAllowance() includes, so small files need a smaller included allowance or paid downloads.
  Done means: one-cent text is gone from the pages, docs, SDK quotes and price manifests, the §4.2.3a deviation in AGENTS.md is updated, and small-file downloads still pass the price-floor test. A change to the wording of the Terms needs the owner's approval.
  cronly will store every account's definitions here and rebill its users once this price is live (cronly todo/hashbin_storage.md).
  Owner 2026-12-25 (asked in session): each upload includes 100 downloads; both parts at the generated floor (465 µ$ an upload, 28,500 µ$ a GB-month).
  Live price 465 µ$ an upload or extension plus 28,500 µ$ a GB-month, no minimum, 100 downloads included (docs/business/prices.md). Files paid for earlier keep their allowance. API replies keep cost_cents in whole cents, rounded up, because fragment-kit and P2PMFA require it. Terms wording waits in upload-price-terms.
- [x] Approve the new storage price wording in the Terms ^upload-price-terms who:curt needs:legal,decide done:2026-12-25
  frontend/terms.html §3 still gives the old price: $0.03 per gigabyte per month, rounded up to the next cent. The live price is never higher. Proposed first two sentences: "Each upload or extension costs $0.000465 plus $0.0285 per gigabyte per month of retention, charged from your balance when you upload or extend, rounded up to the next millionth of a dollar. There is no minimum charge." The rest of the item stays.
  Owner approved the wording 2026-12-25 (asked in session); frontend/terms.html §3 now gives the live price.
