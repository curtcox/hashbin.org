# HashBin.org: work

The work list for this repository, in [Tasklines](https://github.com/curtcox/todo/blob/v0.1.0/docs/formats/tasklines.md):
the only source of truth for what is done, what blocks launch and what's next. If another
document disagrees with it, this file wins. Agents: see "Work tracking" in [AGENTS.md](AGENTS.md).

- **Last audited:** 2026-11-25 (rows checked against the code, the docs and the live sites; live acceptance items were not rerun)
- **Production:** `https://hashbin.org`, `https://256t.us` and `https://hashbin.app` deploy on every push to `main`. The first-party editors on `*.hashbin.page` (plus `pages.hashbin.us`) and the AI credential host `ai.hashbin.page` deploy when the owner dispatches their workflows. Only Python Online is enabled on the run domain.
- **Overall:** Feature-complete for an MVP backend. **Not ready to accept customers** — see the launch blockers below.

Tasks keep the IDs STATUS.md gave them: `L…` launch blockers, `S…` soon after launch, `B…`
backlog. Work needing dashboards, credentials or legal decisions is `who:curt`; `#external`
marks work with outside effects. Finished areas and their plans: [done/README.md](done/README.md).

Other planning documents:

- `todo/master_plan.md`: vision, architecture, and the 21 architectural decisions
- `todo/<plan>.md`: one plan per open task; each task's notes name its plan
- `docs/README.md`: index of operator and developer documentation
- `todo/user_stories.md`: per-story UI/API status
- `todo/deployment_setup.md`, `todo/deployment_checklist.md`, `docs/deployment.md`: deployment how-to

- @curt Owner can:decide,review,release,secrets,ops,legal
- @claude Coding agent can:js,tests,docs

## Launch blockers

Everything here must be ✅ before the beta banner comes down and customers are accepted.

- [/] Production Clerk keys (`sk_live_`/`pk_live_`) in GitHub secrets ^L1 needs:ops who:curt #external
  Production Clerk instance on `clerk.hashbin.org` with Google and GitHub sign-in; webhook delivering; `/health` healthy; the owner's account is on its production user ID.
  Left: GitHub, linking and mobile browser checks (CL10).
  `todo/clerk_remaining.md`
- [x] Stripe live mode ^L2
  Superseded by L24: HashBin takes no card payments since money moved to tally (2026-12-09).
  Remove the Stripe secrets and webhook endpoint once L24 is live.
- [x] Health check flags missing payment configuration ^L3
  `/health` → `checks.tally` (TALLY_KEY and a way to reach tally); `checks.stripe` is gone with Stripe.
- [x] `256t.us` DNS, TLS, and content worker live ^L4
  `https://256t.us` is served by the content Worker on Workers custom domains (DNS record and certificate created on deploy).
- [/] Real Terms of Service ^L5 needs:legal who:curt after:L21
  Draft in `frontend/terms.html`, marked DRAFT.
  Owner: fill in placeholders, confirm the policy choices, remove the DRAFT notice.
  Owner decision: no lawyer review for L5–L7 and L19–L20.
  Checklist: `docs/legal-review.md`.
- [/] Privacy Policy ^L6 needs:legal who:curt after:L21
  Draft in `frontend/privacy.html`, marked DRAFT.
  Same checklist.
  Reporter contact details are visible to signed-in users.
- [/] DMCA designated agent registered, with contact info on the site ^L7 needs:legal,ops who:curt #external after:L21
  `frontend/dmca.html` drafted (notice and counter-notice requirements, repeat-infringer policy).
  Owner: register the agent with the U.S.
  Copyright Office and fill in agent details; set up NCMEC CSAM reporting.
  See `docs/legal-review.md`.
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
- [/] End-to-end production test: real OAuth login, real deposit, upload, download from 256t.us, dispute, deletion ^L11 needs:ops who:curt #external after:L1
  Passed in production: Google sign-in, a live $1.00 deposit credited by the webhook, upload, unchanged download from `https://256t.us/{cid}`, dispute block (451) and deny (200), uploader delete (404); alias claim, renewal, personal override, transaction history and anonymous redirect/inline download.
  **Remaining:** rerun sign-in on the live Clerk instance (L1); a paid two-account alias sale and identified redirect (B17), which needs a second funded account.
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
- [/] TAKE IT DOWN Act removal process for non-consensual intimate images ^L19 needs:ops,legal who:curt #external
  An "Intimate image shared without consent" reason on `/disputes/submit.html` (signature, good-faith statement, contact) blocks the content at once, never expires, replaces any other open dispute and skips the re-report cooldown; details are admin-only.
  A critical alert fires on filing and hourly once a report is within 24h of its 48-hour deadline; the admin page lists these first.
  Upholding removes the CID and blocks re-upload.
  Notice at `/take-it-down.html`, linked from the form, footer, Terms §6, Privacy, DMCA, FAQ and sitemap.
  **Left:** set `ALERT_WEBHOOK_URL` (S3); confirm the notice wording (`docs/legal-review.md` item 8).
  Runbook: `docs/ADMIN_SYSTEM.md`.
- [x] Card fee on deposits: clear, accurate wording ^L20
  Superseded by L24: tally takes card payments and shows its fee; HashBin's pages and Terms §3 point there.
- [ ] Form the operating entity and move accounts into it ^L21 needs:ops,legal who:curt #external
  Recommended: a Missouri single-member LLC ($50 online, no annual report).
  Then EIN, business bank account, and Stripe, Cloudflare, Clerk, domains and the DMCA registration in its name.
  Supplies `[LEGAL ENTITY NAME]` for L5–L7.
  Costs, risks and the reserve: `docs/business/`.
  Owner 2026-12-16 (asked in session): confirmed: form the LLC first; legal pages wait for it
- [/] Bound what one file can cost: download allowances tied to paid storage ^L22 needs:ops who:curt #external
  Prepaid reservations across isolates, capped by the storage reserve; target 2,000/paid GiB-month and a 5,000 minimum where affordable.
  Cache hits consume allowance; exhaustion returns 429; bandwidth purchases prepay counts at ≥ $4/M (now $3/M, ^sku-ceiling).
  **Left:** WAF rule and live acceptance (`todo/cost_safety_cloudflare.md`).
  `docs/cost-safety.md`
- [ ] Only invited people can create accounts ^L23 needs:ops who:curt #external
  Production sign-up is open to any Google or GitHub account; the beta banner is the only warning.
  **Decision: Clerk's Restricted sign-up mode**, inviting each user; no app-side gate.
  Steps: `todo/clerk_remaining.md` CL16.
  Lift it when the banner comes down (L12).
- [/] Money in tally (Phase 2 of ../tally docs/PLAN.md) ^L24 needs:ops who:curt #external
  Launch provisioning 2026-12-12: service registered, GitHub `HASHBIN_TALLY_KEY` stored with Keychain backup, production deployed, verified opening credit and matching allowance. Acceptance starts a loopback tally fixture; all 15 API suites, 44 browser tests and 2,500 native funded requests pass. Account moves settle consumption before exposing the replacement profile, and explicit balance reads refresh tally even with a valid cached lease.
  Done in code: every charge meters the user's hashbin allowance in tally, keyed by the linked devicebasedauth.org account (`src/durable-objects/tally.js`, client vendored in `src/vendor/tally/`); credits return unsettled use or come back by tally service credit; deposits and donations answer 410 with tally's top-up URL; Stripe, its webhook and the `stripe` dependency are gone.
  Remaining owner steps: retire legacy Stripe secrets and verify a live paid settlement.
  Prices checked against tally's overhead (tally B8, 2026-12-09): at most 0.23% of a charge, inside the 8% `revenueKept` sets aside; no price changed (`src/services/tally-overhead.test.js`).
- [ ] Remove "Unstable Beta — Do not use" banner ^L12 after:L1,L5,L6,L7,L11,L19,L21,L22,L23,L24
  `frontend/js/banner-config.js`.
  Do last.

## Soon after launch

- [x] R2 cleanup of soft-deleted content ^S1
  Deletions queue the CID in the DeletionRecord; the daily cron removes the bytes after 24h (200 per run; the `.deleted` marker stays).
  Re-uploading, extending or donating to deleted content returns 410 before charging.
- [x] Clerk webhook endpoint `POST /api/webhooks/clerk` ^S2
  Svix-verified; `user.deleted` soft-deletes the profile and disables its API keys; `user.created`/`updated` ensure a profile exists.
  Configured in production (L1).
- [x] Operator alert delivery (email/webhook) ^S3
  **Decision: generic webhook.** New alerts POST to `ALERT_WEBHOOK_URL` (Slack/Discord-compatible JSON); `POST /api/admin/alerts/test` checks delivery.
  **Ops:** create the webhook and set the `ALERT_WEBHOOK_URL` GitHub secret.
- [x] Admin dispute review UI ^S4
  `/admin/disputes.html` (admin sign-in only): open disputes with reporter contact and evidence; under review, deny and uphold (takedown with a public reason); repeat-infringer list.
- [x] Deletion transactions shown in transaction history ^S5
  "Content Deletion" rows with the reason and closed dispute, plus a filter option.
- [x] Developer app update/delete (`PATCH`/`DELETE /api/developers/apps/{id}`) ^S6
  Owner-only (others get 404), with Edit/Delete in the developer console; delete is a soft delete.
  Redirect URIs must be https or localhost with no fragment.
  App names are HTML-escaped everywhere they're shown.
  OAuth tokens can't manage developer apps.
- [ ] Production OAuth third-party publishing smoke test ^S7 needs:ops who:curt #external
  `done/third_party_publishing.md` "Production Deployment Verification".
- [x] Donation UI for content ^S8
  Retired 2026-12-09 with Stripe (tally T11): donations need a DBA user funding a hashbin allowance, so the anonymous card donation card, route and helpers are gone; `/api/donate/cid/{cid}` answers 410.
- [x] Dev-dependency vulnerabilities (wrangler, playwright, sharp, eslint plugins) ^S9
  `npm audit` reports 0 in the root and in `examples/textpad-expo` (2026-12-11): wrangler 4.173.1, c8 12, Expo 57.0.34, and npm overrides for the packages whose parents still ask for vulnerable versions. GitHub's Dependabot lists the current set.
- [x] Per-IP rate limit on dispute submission (10/hour per plan) ^S10
  Counted per hashed IP in hourly buckets in the DisputeIndex, before any other check; returns 429 with `Retry-After`.
  The report form explains the wait.
- [x] Delete button for uploaders on the upload detail page ^S11
  Shown only when an authenticated `GET /api/content/{cid}` returns `is_owner`; asks for confirmation.
  The public view of that endpoint omits uploader and payer IDs and the deletion reason.
- [x] Make the Playwright E2E suite runnable and run it in CI ^S12
  `npm run test:e2e` starts or reuses `npm run dev:local` (Chromium; `E2E_ALL_BROWSERS=1` for all) and runs in the local API workflow and deploy CI.
- [x] Fix the legacy grep-based shell checks in `npm test` ^S13
  `npm test` runs them after the unit tests; the supplier checks need `npm run dev:local`.
- [x] Track upheld copyright removals per uploader (repeat-infringer policy) ^S14
  An admin removal that closes a copyright dispute records a strike (one per CID); `GET /api/admin/repeat-infringers`; the nightly alert fires at 3 strikes in 365 days.
  Closing an account is manual.
- [x] Expired disputes unblock their content ^S15
  The nightly job closes non-copyright disputes after 30 days and deletes the `{cid}.disputed` marker (`src/index-expired-disputes.test.js`).
- [x] Pricing examples and retention wording match billing ^S16
  Pricing page, FAQ and docs use billing's calendar months, whole-cent rounding and the 90 MB limit; re-uploading existing content is charged as an extension.
- [/] Cap prepaid retention; say what happens to it if HashBin shuts down ^S17 after:L5
  Outstanding retention is capped at 10 years across uploads, extensions, donations and DO enforcement.
  Terms §7A: 30 days' notice of a shutdown, downloads and an account-data copy during it, and a refund of remaining balance; prepaid storage and alias terms past shutdown are not refunded.
  Closing an account without cause refunds the balance (§7).
  **Left:** the legal pages are still drafts (L5).
  `docs/cost-safety.md`
- [x] Update Cloudflare prices in cost estimation ^S18
  Shared prices in `src/utils/cost-policy.js`: $0.30/M Workers, free R2 egress, class A/B, CPU and DO rates.
  Estimates and hourly monitor share it; download costs scale by request count.
- [x] Copyright disputes shouldn't restore content without a counter-notice ^S19
  **Decision: copyright reports never expire.** Content stays blocked until an admin decides.
  A recorded counter-notice (`PATCH /api/admin/disputes/{cid}` `action: counter_notice`, or the admin page) restores the content 12 weekdays later unless a court action is recorded first.
  DMCA §2–3, Terms §6, FAQ and the report pages say so.
  Open owner question on deleting upheld content: `docs/legal-review.md` item 5.
- [/] Hourly cost monitor and automatic brake ^S20 needs:ops who:curt #external
  Hourly GraphQL cost monitor with retry-safe monthly snapshots and 93-day history, completed-month refreshes, sampled per-file counts, $25/$50 alert and brake, monthly kept revenue, the `/admin/costs` page, and export/invoice reconciliation.
  Delivery and reservations fail closed on invalid safety state.
  **Left:** external setup and live evidence in `todo/cost_safety_cloudflare.md` CF1–CF10 and `todo/cost_safety_stripe.md` ST1–ST5.
  Runbook: `docs/cost-safety.md`
- [ ] Cloudflare usage-based billing notifications ^S21 needs:ops who:curt #external
  Check the account's eligibility for Workers/R2/DO usage notifications before configuring thresholds (Cloudflare lists them for Professional-or-higher pay-as-you-go accounts).
  Record any gap and the owner's monitoring or plan decision.
  There is no hard spending cap.
  `todo/cost_safety_cloudflare.md` CF6
  §4.3.1 (AGENTS.md, Deviations): until notifications exist, gate sign-up (L23).
- [/] Cache 256t.us downloads and cut R2 reads per download ^S22 needs:ops who:curt #external
  Explicit Cache API (max 1 hour, bounded by expiry), two reads for v2 metadata, legacy markers and serialized availability writes.
  Reservations recheck takedowns every minute.
  Local cache tests pass; regional acceptance remains.
  `docs/decisions/edge_cache.md`.
- [x] Availability statistics: served versus 429 per file, visible from every 429 and to everyone who paid to store or serve it ^S23 who:claude done:2026-12-14
  `todo/availability_stats.md`
  Phases 1-5 and the cost rows and divergence monitor deployed 2026-12-14 (0705ac2..5f1ecd9); SDK v0.8.0; live checks of the routes pass. Owner-side live acceptance is ^S23-live.
- [/] devicebasedauth.org device-bound keys and account linking ^S24 needs:ops who:curt #external
  Detail moved from STATUS.md: todo/dba_integration_status.md
  Account circle activation in production: set the DBA_API_KEY secret (a funded verifier key of the hashbin.org audience owner), then CIRCLE_ACTIVATION = "on" in wrangler.toml [vars]; off, existing bindings are still enforced and none can be made (DBA B19)
- [x] Sign in with devicebasedauth.org alongside Clerk ^S25 done:2026-11-27
  Direct browser sign-in implemented: non-extractable SDK key in IndexedDB; saved devices bypass Clerk; shared API transport signs each request and answers nonce/gate challenges; uploads and publishing use it too.
  A revoked device never silently falls back to Clerk.
  Device sessions reach session routes except `ACCOUNT_SESSION` (minting credentials, ending the account); link controls are hidden for devices.
  SDK v1.4.0 vendored with pinned source integrity and a checked minified hash.
  Stage A is optional (owner chose direct sign-in, 2026-11-27).
  Live browser enrollment, device-only account access across reloads and revocation refusal verified (2026-11-27); test credential revoked.
  Link controls explicitly hide with inline display because shared button styles override the native hidden attribute; they stay hidden if loading link state fails.
  Regular Clerk/Google sign-in was restored and verified after the test.
  Publishing carries the verified original request into its internal upload so URL-bound proofs are not replayed; the regression test also checks approval reuse and revocation.
  `todo/dba_integration.md`
- [ ] Live acceptance of availability statistics ^S23-live who:curt needs:ops #external
  Seen in production: a file exhausting its allowance shows 429s with X-HashBin-Limit-Reason and Link, and its counts on info.html#availability; optionally give the zone WAF rate rule a custom body linking there (CF5). todo/availability_stats.md Phase 6.
- [x] Fix dev-dependency vulnerabilities (vite critical, semver moderate) ^dev-audit-2026-12 who:claude needs:js done:2026-12-16
  Root: vite (critical, GHSA-p4f5-76q4-ffq7 / dependabot#137) and semver (moderate, GHSA-rfgr-cjwv-66j6); examples/textpad-expo: semver (moderate). Runtime audit (npm audit --omit=dev) is 0. Fixable via npm audit fix.
  npm audit fix in root and examples/textpad-expo: 0 vulnerabilities in both; 164 unit test files, lint (0 errors) and check:file-sizes pass.

## Backlog

- [x] Payer ↔ contester messaging, email notifications, paid moderation (Decision #19) ^B1 who:claude done:2026-12-14
  `todo/content_moderation.md`, `todo/user_stories.md`
  Dispute threads between uploader (signed in, SKU dispute_message 331 µ$) and reporter (appeal token, free), 2,000 chars and 20 per side, read-only once closed, none for NCII/alias; in-app notices on the dashboard; owner reads threads on the admin page; paid moderation dropped (owner 2026-12-14). docs/dispute-decisions.md#messages
- [x] Tiered automated/AI dispute escalation and appeals ^B2 who:claude done:2026-12-14
  `done/content_dispute_resolution.md`
  Tiers 1 (rules) and 2 (Claude via DBA) decide disputes, owner-approved 2026-12-14; 7-day appeal window, one appeal per decision to the next tier; copyright/NCII never auto-denied, $50+ and non-text go to the owner; DISPUTE_AUTOMATION=off kill switch. docs/dispute-decisions.md
- [ ] npm distribution of `hashbin-sdk` ^B3
  `done/third_party_publishing.md`
  packages/hashbin-sdk/ template + scripts/build-npm-sdk.mjs build hashbin-sdk@0.8.0 byte-identical to /sdk/v0.8.0/ (npm pack checked, 16 kB). The name is free on npm. Left: the owner publishes.
  Code done; publishing is the owner's (B3-publish)
  - [ ] Publish hashbin-sdk to npm (npm run build:npm-sdk, then npm publish dist/npm/hashbin-sdk) ^B3-publish who:curt needs:secrets
- [x] Developer webhooks and bulk operations ^B4 who:claude done:2026-12-14
  Site events (all producers, consent, prepaid delivery, J8 conventions, cross-site acceptance) and `POST /api/bulk` (up to 100 extend/info/delete ops); `done/site_events.md`, `docs/bulk-operations.md`.
  - [x] Cross-site acceptance of site events (HashBin, DBA, subetha, tally) ^B4-acceptance done:2026-12-14
    DBA joined stack (DBA 8691143, pins hashbin d975bfe) verifies HashBin's signed content.published on subetha with HashBin's JWKS, and no event after withdrawal; full suite incl. examples passed locally.
- [-] Peer-to-peer balance transfer ^B5 needs:decide who:curt
  `todo/balance_transfer.md` — undecided whether it should exist
  Owner 2026-12-16 (asked in session): not in HashBin; noted in tally as ^balance-transfers
- [x] Uploads larger than 90 MB (multipart, up to R2's limits) ^B6 who:claude done:2026-12-14
  POST /api/uploads (open/parts/complete/abort) up to 5 GiB, verified against the CID before charging; publish.mjs sends big files in parts; checked in local workerd with 200 MB. `done/large_uploads.md`
- [x] Sample third-party integration app ^B7
  Textpad in three versions: web (`frontend/docs/textpad/app.html`), Expo and Flutter (`examples/`), each with a walkthrough at `/docs/textpad*.html` generated by `scripts/docs/generate-textpad-docs.py`.
- [ ] Append-only event log to R2 for every state change (Decision #15, RPO ≤1h) ^B8
  Deferred by the L10 decision
- [x] Enforce per-content download allowances (MTBR) on 256t.us ^B9
  Replaced by L22 prepaid reservations.
  MTBR pacing remains only in the local-development download handler.
  `docs/api-rate-limiting.md`
- [x] Alternate-supplier fallback on 256t.us ^B10 who:claude done:2026-12-14
  `done/support_cid_redirects.md`
  256t.us 302s expired files to a random active verified supplier (list rides the cached 404 reservation refusal); tests in supplier-redirects.test.js and 256t-content index.test.js
- [/] Funded downloads: no 429 for accounts and keys with download budget left ^B11 needs:ops who:curt #external
  Done in code: account, key and grant budgets; serialized prepaid leases; scoped OAuth; signed links; revocable browser sessions; protected paths; brake bypass and hard stop; an ordered accounting outbox; cost monitoring.
  Unit tests and the native two-Worker acceptance (`npm run test:funded:local`) gate deployment.
  **Left:** WAF rule and live acceptance in `todo/cost_safety_cloudflare.md`; Stripe items in `todo/cost_safety_stripe.md`.
  `todo/funded_downloads.md`
- [x] Least-privilege keys: every credential holds only declared scopes and caveats ^B12
  Route table with default deny; scoped, hash-only `hbk_` API keys (90-day default); caveats (spend limit, retention, size, types, CIDs, grant expiry) with one monthly spend limit per key or grant; user-narrowed OAuth consent, per-install grants, single-use codes; scoped `hba_` admin keys; per-purpose HKDF signing keys.
  Only deleting two unused secrets remains (owner).
  `todo/scoped_keys.md`
- [/] Browser client safety: no JavaScript-readable tokens on shared origins, CID-verifying SDK, hosted per-save approval ^B13
  Deployed on hashbin.org: hosted per-save approval, DPoP allowances, CID-verifying SDK, refresh-token reuse detection and client binding, upload price ceilings, shared-origin acknowledgment, per-grant activity and revoke-all, versioned SDK with SRI, and guidance.
  First-party editors moved to their own origins: `pages`, `python`, `manim`, `gnuplot`, `sheets`, `modl`, `diagram`, `upload`, `textpad`, `audio`, `r`, `livelier`, `apptron`, `gripeline` and `slides` on `*.hashbin.page`, with the Pages preview on `pages.hashbin.us`; each has a canonical callback, response policies and safe draft recovery.
  **Left:** live Clerk sign-in in Safari and Firefox.
  `docs/owned-app-hosting.md`, `todo/browser_client_safety.md`
  - [ ] Live Clerk sign-in checks in Safari and Firefox ^B13-browsers needs:ops who:curt #external
  - [x] Isolate the Gnuplot editor's worker ^B13-gnuplot done:2026-12-14
    Gnuplot runs its WASM engine in createSandbox({ origin: 'opaque' }) since 2026-10-30 (GnuPlotOnline src/gnuplot-sandbox.js); live checkApp on gnuplot.hashbin.page 2026-12-14 shows no worker-origin advisory
  Gnuplot's worker advisory is gone (engine in the opaque SDK sandbox); left: live Clerk sign-in in Safari and Firefox.
- [/] Security notes and case studies: published record of problems, detection, demonstration and fixes; HashBin-first remedies ^B14
  Security notes SN-2026-001–009 and the app safety checks are published.
  The hosted sandbox runs on `hashbin.app` with registry controls, a 20k/day app cap, a $5/month brake and SDK v0.4.0; Python Online's opt-in persistent home passes live persistence and isolation checks.
  **Left:** runtime pins, PSL eligibility (`hashbin.app` expires 2027-10-28), Firefox restart and Safari retention measurements.
  H6 customer hosting is planned.
  `docs/hosted-run-origin.md`, `todo/hosted_run_origin.md`, `todo/app_hosting.md`, `todo/security_case_studies.md`
  - [ ] Pin the hosted runtimes ^B14-pins needs:ops who:curt #external
    Prepared 2026-12-14: hashes in workers/run-origin/pins/, pin-runtime --dry-run verified Pyodide 314.0.7 core (13.5 MB, 8¢ for 120 months). Waits on the owner: publish.mjs authorize, then the pin command in docs/hosted-run-origin.md; then PythonOnline loads the core from /r/.
  - [ ] Check hashbin.app's Public Suffix List eligibility ^B14-psl needs:ops who:curt #external
  - [ ] Measure Firefox restart and Safari retention ^B14-measure who:curt
- [/] Automate the production deployment checklist ^B15 needs:ops who:curt #external
  Deploy CI gates on the audit and all local acceptance suites, checks required secrets and live key modes before any Cloudflare write, and runs `npm run verify:production` (health, commit/HTML consistency, content health, auth and webhook refusals, HTTPS redirects, security headers, hosted-origin security); the smoke workflow runs it every six hours.
  **Left (owner):** provider and legal acceptance, deleting retired secrets, live browser checks and production backup evidence (`todo/deployment_checklist.md`).
- [/] Dedicated page for a developer's apps, with search, sorting and filters ^B16 needs:review who:curt
  `/developers/apps` lists every app with search, sorting and filters kept in the URL, and expands a row for edit, hosted sandbox, safety check and delete; `/developers` keeps registration, counts and the five latest apps.
  **Left:** a look with real apps.
- [x] Aliases: global (yearly fee, bought and sold for balance) and personal (owner-only override) names for CIDs, resolved at `256t.us/@{name}` ^B17
  $1/year global names, prepaid 1¢/month personal overrides, 10% seller fee (10¢ minimum), listings and held offers, retry-safe accounting, renewal and expiry, scoped APIs, cost brake, dashboard and public history, moderation, backups and SDK v0.5.0.
  Owner policies: no shutdown refund; upheld trademark reports only suspend.
  Live claim, renewal, personal override and anonymous redirect pass; the two-account sale is in L11.
  `done/aliases.md`
- [x] gripeline pipeline editor dedicated hosting and Publish ^B18
  `https://gripeline.hashbin.page/` is deployed with registered client `app_dc8bf51a-ebee-4ef0-879e-1cccbfc1a01b`, source-only draft recovery and a passing real paid save.
  `docs/owned-app-hosting.md`
- [x] Separate AI credential host for opt-in Fragment Kit clients ^B19
  `ai.hashbin.page` serves four immutable entries: `/v0.4.0/` (Python), `/v0.4.3/` (R), `/fleet-v0.4.3/` (nine editors) and `/slides-v0.4.4/` (Slidev Online, deployed 2026-11-25).
  Every deploy preserves earlier entries byte for byte; Chromium, Firefox and WebKit pass key and PKCE handoff, consent, Forget and stale-popup checks with mocked providers.
  Native Safari is unverified.
  `docs/ai-host.md`
- [/] Opaque DOM execution in the browser SDK ^B20 needs:ops who:curt #external
  SDK v0.6.0 with opt-in `execution: 'frame'` (opaque origin, private message port, parent fetch proxy) is live at `/sdk/v0.6.0/` with matching integrity hashes.
  Fragment Kit v0.4.4 vendors it, and Slidev Online is deployed on `slides.hashbin.page` with that kit.
  **Left:** live acceptance of DOM mode in Slidev Online; Slidev's own fidelity and performance gates are tracked in its repository.
  `todo/opaque_dom_sandbox.md`
- [/] Joined accounts with DBA ^B22
  J1: `/api/dba/summary` (balance:read) normalizes cents to µ$, read-only service opt-in creates no device record, and history records the joined-view actor.
  Owner approved 1¢ per refresh pending a µ$ meter (2026-11-29).
  Price-floor check covers the bounded scan.
  Generated build-report suites are excluded from unit discovery.
  Month history reads are bounded; oversized histories fail explicitly.
  Deployed service opt-in is advertised explicitly.
  J8 discovery, generated OpenAPI/llms.txt and an authenticated MCP balance tool are published (exact routes plus documented regex patterns).
  Further phases: `../device-based-auth/todo/joined_accounts.md`.
  B11/J5 joined-account follow-up: current-month DBA spending records are never evicted to make room for a new credential.
  At the 100-record bound, new spenders are refused until a counter resets or a zero-spend slot can be reused.
  This prevents evicted credentials regaining their monthly allowance.
  B11/J5: paid summaries return filtered current-month per-credential µ$ spending (maximum 32 IDs), and discovery advertises credential_spend_version 1.
  Existing shell tests now follow request-aware upload authentication and include the full receipt object when checking its fields.
  B11/J5 readiness: discovery advertises credential_spend_covers_recurring because later alias renewals/offers use the stored DBA spender, current-month counters are retained, and credential status/expiry/caps are rechecked before a later debit.
  Foreground read maps alone are insufficient for composite budget consent.
  Code done on all sites (DBA B11). Left: production setup (B22-events-live here, cronly ^B3-events-live, subetha ^site-events-live; each repo has scripts/generate-site-event-keys.mjs) and J4 transfers, which wait on DBA D19 (legal).
  - [ ] Turn on HashBin's site events in production (joined accounts J7) ^B22-events-live who:curt needs:secrets,ops #external
    node scripts/generate-site-event-keys.mjs | gh secret set SITE_EVENT_KEYS --repo curtcox/hashbin.org; set DBA_EVENTS_KEY (DBA key, scope events:issue, hashbin.org audience); push to deploy; as DBA operator set the hashbin.org audience revocation_webhook to https://hashbin.org/api/dba/events; check /.well-known/jwks.json has a key, then one consented content.published reaches subetha. docs/site-events.md
- [/] Vendor integrations with DBA (devicebasedauth.org B17) ^B23
  Detail moved from STATUS.md: todo/dba_vendor_integrations_status.md
  - [ ] Set STEPS_KEYS_SECRET and DBA_MODERATION_KEY in production ^B23-secrets needs:secrets who:curt #external
- [/] Self-hosted 256t content with fallback in the browser SDK ^B24 needs:ops who:curt #external
  SDK v0.7.0 adds `selfHosted` (`256t-self-hosted/v1` manifest or CID list) to `createClient`, plus `retrieveContent()` without a client: listed CIDs load from the site first and fall back to `contentBaseUrl` on a miss, error or CID mismatch.
  Deployed: live `/sdk/v0.7.0/hashbin.js` matches its SRI (2026-12-08).
  Fragment Kit v0.8.1 vendors it and reads the same manifest format; All twelve Fragment Kit editors are live on it, including Python Online, which self-hosts its gallery's 13 CIDs (2026-12-08).
  **Left:** canonical `*.hashbin.page` origins not restaged.
  `frontend/docs/sdk.html#self-hosted`
- [ ] Agents can register apps by REST and MCP, without a browser ^B25 needs:js
  `POST /api/developers/apps` refuses every delegated credential and `/mcp` has no app tools, so registering Todo (2026-12-11) needed the owner's browser.
  Plan: an `apps:register` scope limited to origins the owner names, an `apps:read` scope, `register_app` and `list_apps` tools, a command-line script, and a check for other browser-only gaps.
  **Needs:** owner decisions D1–D5, chiefly changing the "never delegable" rule.
  `todo/agent_app_registration.md`
  Owner 2026-12-16 (asked in session): D1-D5 accepted as recommended in todo/agent_app_registration.md
  - [x] MCP tools for the gaps in docs/mcp-coverage.md (balance history, availability, extend, rate-limit purchase, global alias value, suppliers) ^mcp-gaps needs:js who:claude done:2026-12-19
    Rows marked gap in docs/mcp-coverage.md; each tool runs its route via invokeRoute like the others, paid ones with a dryRun quote
    Seven tools in src/api/mcp-account-tools.js (balance_history, list_availability, extend_content, buy_download_allowance, get_alias, set_global_alias, list_suppliers); paid ones quote by dry run; no gap rows left in docs/mcp-coverage.md; tests src/api/mcp-account-tools.test.js
  - [ ] Check agent app registration in production ^B25-prod who:curt needs:secrets
    Make a key on /api-keys-create.html with apps:register (and apps:read) and the app's origin; then HASHBIN_API_KEY=… node scripts/register-app.mjs --name Test --redirect https://<origin>/ prints a client ID, the same again with existing, and a page on that origin saves with it. MCP register_app with the same key does the same; another origin answers 403 app_origin_not_allowed. Delete the test app on /developers/apps.
  - [ ] devicebasedauth.org copies HashBin's new MCP catalog (list_apps, register_app and the ^mcp-gaps tools) and offers hashbin:apps:read when connecting a client ^dba-apps-catalog who:curt #external
    Copy frontend/mcp/tools.json into DBA's spec/tools/. DBA must not offer apps:register until a DBA grant can carry app_origins (HashBin leaves it out of DBA_ACTIONS).
  Built 2026-12-18: apps:read/apps:register + app_origins caveat, safe retries, 100-app limit, agent-browser exception, key form/consent/dashboard UI, MCP list_apps/register_app, scripts/register-app.mjs, docs/mcp-coverage.md; tests in src/api/developer-apps.test.js. Left: ^B25-prod (owner), ^dba-apps-catalog, ^mcp-gaps
- [x] Work down the file size ratchet ^B21
  Per-type size limits run in the pre-push hook, unit tests and deploy CI (`scripts/check-file-sizes.mjs`); the baseline is empty.
  The split Diagram Editor is deployed (owned-app run 45635242813).
- [x] Update vendored tally client to client-v0.1.1 ^tally-client-0-1-1 needs:js who:claude done:2026-12-13
  Synced and hash-pinned the five client-v0.1.1 files. 1321 unit tests, 24 portable vectors, lint (0 errors), size limits, 16 hosted and 20 DOM browser checks pass. Local funded acceptance passed 2500 requests. Deployment tracked by tally client-0-1-1-rollout.
- [x] Publish a dba-docs/1 docs manifest and search index for DBA's federated docs (DBA B18 DX6, todo in ../device-based-auth/todo/interactive_docs.md) ^docs-manifest who:claude done:2026-12-14
  frontend/docs/manifest.json (dba-docs/1, kit v1.0.7 vendored by sync-docs-kit) + sharded search-index.json: 108 operations (operationIds added to openapi.json), 19 prices, 7 MCP tools, 13 error codes collected from source, 10 concepts (docs/concepts), 9 guide pages; generated /docs/api/ and /docs/concepts/ pages with federated search; CORS in _headers; scripts/docs/build-docs.test.js (drift, validity, coverage). Left: regex routes (x-route-patterns) have no operation entries; wave-1 examples need DBA's example harness
- [x] Publish DBA domain proofs for HashBin-managed hostnames through REST ^dba-domain-proof needs:js,docs,tests who:claude done:2026-12-18
  For supported HashBin-managed origins, provide authenticated REST operations to publish, inspect and remove the DBA proof at the exact hostname’s /.well-known/devicebasedauth.json. Use the existing host-ownership and deployment boundaries, and keep the proof separate from ordinary content or aliases. Consider an MCP wrapper with the same permissions. Coordinate the contract with curtcox/device-based-auth ^dba-domain-proof.
  Update OpenAPI, the API reference, the DBA integration and applicable hosting/operator guides, and MCP tool docs if exposed. Include an executable publish, verify and remove example. Test unauthorized and cross-host writes, public delivery on the exact HTTPS host, retry and cleanup.
  Operator PUT/GET/DELETE publisher + public well-known document; unit tests pass, and DBA's joined check verified REST and MCP publish/cleanup on the local Worker
- [x] Shared personal aliases: refuse a save over an unseen version, and let invited accounts read and repoint a name ^shared-aliases needs:js,docs,tests who:claude done:2026-12-19
  For Todo named lists (curtcox/todo ^named-lists). Owner 2026-12-19: invites by link, not public names. expected_cid on PUT, invites with a one-time code, new scope aliases:share; docs/shared-aliases.md
  1537 unit tests, 34/34 conformance vectors, DBA joined check; docs/shared-aliases.md
- [ ] One client module per Durable Object; callers stop building internal URLs ^B26
  76 files call env.<DO>.idFromName/get directly (USER_PROFILES ~60 sites in 38 files) with hand-written 'http://internal/...' paths; start with USER_PROFILES, one DO at a time
- [ ] One chargeUser() for profile creation, debit and transaction record ^B27 after:B26
  balance/debit is called from 11 files and first-login profile creation (profileExists === false) is repeated in 3
- [ ] One shared JSON response helper; no local json() copies ^B28
  155 raw new Response(JSON.stringify(...)) and ~27 local json/jsonResponse helpers (14 identical); put it in src/api/conventions.js
- [ ] One MICRO_PER_CENT constant imported everywhere ^B29
  10,000 µ$/cent defined 5 times (tally.js, pricing.js twice, skus.js, conventions.js) plus 12 bare 10_000 conversions
- [ ] ESLint boundary rules: DO access only via clients, no raw JSON responses, no local cent constants ^B30 after:B26,B28,B29
  Replaces grep-style tests with no-restricted-syntax/no-restricted-imports so bypasses fail in the editor and CI
- [ ] AGENTS.md: use the DO clients, chargeUser and response helper; never add a local copy ^B31 after:B26,B27,B28
- [ ] Find and add tools that flag duplication and boundary bypasses in CI and release ^B32
  B26-B31 were found by hand; pick tools that would have caught them, run them in deploy.yml and the pre-push hook with a ratchet baseline like check:file-sizes
  - [ ] Evaluate copy-paste detection (e.g. jscpd) over src/ and workers/ ^B32-dupes
    Should flag the 14 identical json() helpers and the repeated debit/profile-create flows (B27, B28)
  - [ ] Evaluate module-boundary checking (e.g. dependency-cruiser or eslint-plugin-boundaries) ^B32-boundaries
    Should flag DO namespace access outside client modules (B26) and keep src/providers/ rules declarative instead of grep tests
  - [ ] Evaluate a repeated-literal check for money and unit constants ^B32-literals
    Should flag 10_000 µ$/cent defined 5 times (B29); eslint no-magic-numbers with an allowlist, or a small script
  - [ ] Wire the chosen tools into lint, the pre-push hook and deploy.yml with a no-growth baseline ^B32-wire after:B32-dupes,B32-boundaries,B32-literals
    Baseline may only shrink, as scripts/file-size-baseline.json; document the commands in AGENTS.md

## Ecosystem principles

One task per declared deviation's plan (AGENTS.md, "Deviations"). When a task is done, remove
its deviation from AGENTS.md in the same commit. Billing notifications (§4.3.1) are `^S21`.

- [x] Let a DBA identity create the account and reach every account route, with Clerk as optional linking or recovery ^dba-only-accounts done:2026-12-14
  §9.2. Plan: `done/dba_only_accounts.md`. All four parts done; §9.2 deviation removed from AGENTS.md. Operator steps are ^dba-account-catalog.
  - [x] Sign in with devicebasedauth.org: create or open the account, HashBin sign-in sessions ^dba-signin who:claude done:2026-12-14
    POST /api/auth/dba/signin/start|finish and `hbs_` sign-in sessions (`src/api/dba-signin.js`, `src/auth/sign-in-sessions.js`); 15 tests in `src/api/dba-signin.test.js`.
  - [x] Step-up hashbin:account device grants reach account routes after online approval ^dba-step-up done:2026-12-14
    `hashbin:account` refused offline; online authorization + answered gate on `ACCOUNT_SESSION` routes (`src/auth/dba-auth.js`); 7 tests in `src/auth/dba-step-up.test.js`.
  - [x] Per-account sign-in methods: turn Clerk, DBA sign-in or step-up off ^sign-in-methods who:claude done:2026-12-14
    GET/PUT /api/account/sign-in-methods; Clerk, DBA sign-in sessions and step-up each enforced when off.
  - [x] Sign-in UI, Account Settings and docs for DBA-only accounts ^dba-only-ui done:2026-12-14
    Sign-in button, callback, auth-loader `hbs_` priority, Account Settings → Ways to sign in; Playwright `frontend/tests/dba-account-signin.spec.js`; docs updated.
- [x] Raise the minimum lease charge so one request covers lease overhead ^min-lease-charge done:2026-12-13
  §4.2.1. MIN_LEASE_CHARGE_UC (8,358 uc, derived in cost-policy.js) is the least a lease keeps; 256t.us leases at least that many requests; funded-margin.test.js checks 1–250 requests; §4.2.1 deviation removed.
- [x] Price in µ$ rather than whole cents, and update AGENTS.md's money rule ^micro-prices done:2026-12-13
  §4.1.1, §4.2.2. 10 former 1¢ SKUs now generated at the 1.5x floor (16–88 µ$) via PRICE_MICRODOLLARS; debits send amount_microdollars and tally spendMicrodollars; AGENTS.md money rule updated.
- [x] List each SKU still above the 50% ceiling with its reason ^sku-ceiling after:micro-prices done:2026-12-13
  §4.2.2. Identified downloads and bandwidth purchases are a flat $3/M (300 uc, generated floor; owner decision 2026-12-13); MIN_LEASE_CHARGE_UC now 12,806 uc; only global_alias_year and alias_sale_fee_minimum stay above the ceiling, as abuse deterrents in docs/business/prices.md.
- [x] Drop unspent user balances from the reserve sum and track them separately ^reserve-balances done:2026-12-13
  §4.3.3. reserve.org sums only fixed costs, prepaid R2, chargebacks and buffer; balances (held in tally) are a separate table; README rule updated; AGENTS.md deviation removed.
- [x] Generate prices from cost-policy.js, with a per-SKU floor test and a ceiling warning ^price-generator done:2026-12-13
  §4.2.3. src/pricing/ (skus.js, generate.js) generates every SKU's floor price from cost-policy.js; generate.test.js checks floors, ceilings and docs/business/prices.md.
- [x] Serve GET /v1/prices from the generator, labeled with operator and platform, with margins ^price-list after:price-generator done:2026-12-13
  §4.1.6, §4.2.4. GET /v1/prices (PUBLIC, cached an hour, any origin) serves the generated table; /api/config links it as prices_url; §4.1.6/§4.2.4 deviation removed.
- [x] Let users export their own data from GET /api/account/export in a documented format ^user-export done:2026-12-13
  §3.1.1. GET /api/account/export (SESSION) serves hashbin-account-export/1 (docs/account-export.md); account page button; privacy and Terms updated; §3.1.1 deviation removed.
- [x] Recover fixed costs through tally's top-up fee and take them out of the storage margin ^fixed-costs done:2026-12-16
  §4.2.2a, §4.2.3a. Owner approved 2026-12-16: tally's fee recovers them; no price change (pricing.org).
- [ ] Dated price review records and published aggregate books ^reviews-and-books
  §4.3.4, §4.3.5. There are no published books and no records of quarterly price reviews.
  - [ ] Keep dated price review records under docs/business/ ^review-log who:curt
  - [x] Publish aggregate books ^published-books done:2026-12-13
    GET /v1/books (hashbin-books/1: 12 months of revenue, kept share, metered costs without double-counted Stripe fees, fixed costs, surplus, margin; cached an hour per edge) and /books.html; reserve held left to ^review-log
- [x] Protocol spec with conformance vectors, and providers behind interfaces ^spec-and-adapters done:2026-12-14
  §3.3.1, §3.3.2. Both parts done; AGENTS.md §3.3.1/§3.3.2 deviation removed.
  - [x] Add spec/ with vectors for upload, retention, Publish approval and aliases ^spec-vectors who:claude done:2026-12-14
    spec/protocol.md and 33 hashbin-http-v1 vectors in spec/vectors; runner spec/run-vectors.mjs; npm run test:conformance passes 33/33 locally and in CI.
  - [x] Put Clerk and R2 behind interfaces, as DBA's src/providers/ does ^provider-interfaces who:claude done:2026-12-14
    src/providers/sign-in (Clerk) and src/providers/storage (R2 + in-memory ObjectStore); providers.test.js enforces the boundary.
- [x] Bound unmetered and unbounded work found by the price model ^bound-unmetered who:claude done:2026-12-13
  §4.1.2, §4.1.3. Upload history in rows (paged before per-file lookups, other sorts over newest 200); alias alarm sweeps receipts 256 per alarm; ExpirationIndex one row per file, paged, rows removed after deletion; repeated provenance statements answered before hashing.
- [x] Generate storage, alias and download prices, and store balances and records in µ$ ^micro-storage after:micro-prices who:claude done:2026-12-14
  §4.2.3a. Owner chose prices as advertised in µ$: $0.03 per decimal GB, whole-µ$ rounding, 1¢ minimum; debits/refunds/records in µ$; deviation §4.2.3a now owner-approved. `done/micro_storage.md`
- [x] Update video X2 for the flat $3-per-million bandwidth price ^video-x2-price done:2026-12-13
  Beat 3 of X2 (episode, x2.py, narration) and the README facts table now show $3 per million possible requests; not re-rendered.
- [ ] Register hashbin:account in DBA's hashbin.org catalog (gates required) and confirm DBA bills the login price to the operator ^dba-account-catalog who:curt
  Needed for step-up device grants (done/dba_only_accounts.md, Operator steps). HashBin already refuses hashbin:account offline and requires an answered gate.
- [ ] Live acceptance of automatic dispute decisions ^B2-live after:B2 who:curt needs:ops #external
  With DBA_MODERATION_KEY able to pay for Claude (DBA operator payer, or a Claude link with DISPUTE_REVIEW_PAYER=link), file a text harassment report in production: expect tier decisions on /disputes/view.html within a minute and a dispute_tier_decision log entry; then appeal it. docs/dispute-decisions.md
- [ ] Email notices for dispute messages ^B1-email after:B1 needs:js #external
  Pick an email provider; then mail the uploader (account email) and the reporter (contact email on the report) when the other side writes, without revealing either address. In-app notices exist: GET /api/account/dispute-messages.
  Owner 2026-12-16 (asked in session): Amazon SES, as DBA uses
  - [ ] Verify hashbin.org in Amazon SES and store its sending key ^B1-ses needs:ops,secrets who:curt #external
- [x] Docs second pass: kit v1.0.8, docs_search, llms docs, reference links, regex-route entries, cross-site links (DBA ^sibling-docs-second) ^docs-second who:claude done:2026-12-15
  Kit v1.0.8; docs_search on /mcp; llms-docs(-index).txt; regex-route templates in the reference; dba:/cronly:/subetha: links via docs/site-manifests; api.html links the reference.
- [x] Publish hashbin's first runnable docs example (upload-and-check) with kit v1.0.10 (DBA ^sibling-docs-second) ^docs-examples who:claude done:2026-12-15
  Kit v1.0.10; /docs/examples/upload-and-check (page, bundle, index, search, llms-docs); Run/Preview off until a runner.
- [x] Set fixedMonthlyCents to HashBin's own bills ^fixed-cents-own who:claude needs:js done:2026-12-16
  701 includes tally's Workers Paid; ours are 405. Affects /v1/books, loss alert.
  fixedMonthlyCents=405 (five domains; Workers Paid belongs to tally); updated /v1/books note, /admin/costs.html, docs/cost-safety.md, and tests (books.test.js, cost-safety.test.js).
- [ ] Set the DBA_DOMAIN_PROOF_KEY deploy secret (random base64url, 32-128 chars, one per environment) ^domain-proof-secret who:curt needs:secrets,ops after:dba-domain-proof
- [x] Publish the DBA audience setup file for one-click registration ^audience-setup needs:js,docs,tests who:claude done:2026-12-18
  GET /.well-known/dba-audience.json (src/api/audience-setup.js); DBA_AUDIENCE_ACCOUNTS names the owner; docs/devicebasedauth.md; unit suite passes
