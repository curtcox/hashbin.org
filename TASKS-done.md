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
