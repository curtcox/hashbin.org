# HashBin.org: work

The work list for this repository, in [Tasklines](https://github.com/curtcox/todo/blob/82743030a7407ae35a89abcde853a261e8251a09134b2a2c74a07f55ff42eede/docs/formats/tasklines.md):
the only source of truth for what is done, what blocks launch and what's next. If another
document disagrees with it, this file wins. See "Work tracking" in [AGENTS.md](AGENTS.md).
Finished tasks are in [TASKS-done.md](TASKS-done.md) and the
[earlier December archive](done/tasks_2026-12.md).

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
- @subetha subetha.us, in ../subetha

## Launch blockers

Everything here must be ✅ before the beta banner comes down and customers are accepted.

- [ ] Production Clerk keys (`sk_live_`/`pk_live_`) in GitHub secrets ^L1 who:claude
  Production Clerk instance on `clerk.hashbin.org` with Google and GitHub sign-in; webhook delivering; `/health` healthy; the owner's account is on its production user ID.
  Left: GitHub, linking and mobile browser checks (CL10).
  `todo/clerk_remaining.md`
  Owner 2026-12-31 (asked in session): agents may run this as a guided session with the owner present. Limits: the owner starts the session, signs in, approves, accepts any terms and makes any key personally; agents never type passwords or add money; it shares the $25 total agreed for live checks. Where an agent can't click (Firefox, Safari), read the steps out and record the results.
- [ ] Real Terms of Service ^L5 needs:docs who:claude
  Draft in `frontend/terms.html`, marked DRAFT.
  Owner: fill in placeholders, confirm the policy choices, remove the DRAFT notice.
  Owner decision: no lawyer review for L5–L7 and L19–L20.
  Checklist: `docs/legal-review.md`.
  Owner 2026-12-31 (asked in session): use the terms approved for devicebasedauth.org on 2026-12-30 (its frontend/terms.html and privacy.html) for the entity, address, contact, age, venue, liability cap and refunds; where a draft leaves a choice open, say what the code does today; no lawyer. Do not publish: the owner reads each page first (^legal-approve).
- [ ] Privacy Policy ^L6 needs:docs who:claude
  Draft in `frontend/privacy.html`, marked DRAFT.
  Same checklist.
  Reporter contact details are visible to signed-in users.
  Owner 2026-12-31 (asked in session): use the terms approved for devicebasedauth.org on 2026-12-30 (its frontend/terms.html and privacy.html) for the entity, address, contact, age, venue, liability cap and refunds; where a draft leaves a choice open, say what the code does today; no lawyer. Do not publish: the owner reads each page first (^legal-approve).
- [ ] DMCA designated agent registered, with contact info on the site ^L7 needs:legal,ops who:curt #external
  `frontend/dmca.html` drafted (notice and counter-notice requirements, repeat-infringer policy).
  Owner: register the agent with the U.S.
  Copyright Office and fill in agent details; set up NCMEC CSAM reporting.
  See `docs/legal-review.md`.
  Owner 2026-12-31 (asked in session): HashBin stays an invite-only beta until 2027-07-01; public launch work waits until then. This does not wait: files are already public. The LLC exists, so the agent can be registered in its name.
- [ ] End-to-end production test: real OAuth login, real deposit, upload, download from 256t.us, dispute, deletion ^L11 needs:ops who:curt #external after:L1 start:2027-07-01
  Passed in production: Google sign-in, a live $1.00 deposit credited by the webhook, upload, unchanged download from `https://256t.us/{cid}`, dispute block (451) and deny (200), uploader delete (404); alias claim, renewal, personal override, transaction history and anonymous redirect/inline download.
  **Remaining:** rerun sign-in on the live Clerk instance (L1); a paid two-account alias sale and identified redirect (B17), which needs a second funded account.
  Owner 2026-12-31 (asked in session): HashBin stays an invite-only beta until 2027-07-01; public launch work waits until then.
- [ ] TAKE IT DOWN Act removal process for non-consensual intimate images ^L19 who:claude
  An "Intimate image shared without consent" reason on `/disputes/submit.html` (signature, good-faith statement, contact) blocks the content at once, never expires, replaces any other open dispute and skips the re-report cooldown; details are admin-only.
  A critical alert fires on filing and hourly once a report is within 24h of its 48-hour deadline; the admin page lists these first.
  Upholding removes the CID and blocks re-upload.
  Notice at `/take-it-down.html`, linked from the form, footer, Terms §6, Privacy, DMCA, FAQ and sitemap.
  **Left:** set `ALERT_WEBHOOK_URL` (S3); confirm the notice wording (`docs/legal-review.md` item 8).
  Runbook: `docs/ADMIN_SYSTEM.md`.
  Owner 2026-12-31 (asked in session): send urgent service alerts to one private SubEtha topic that notifies the owner's phone. Agents may set it up, with the owner approving the topic and token at devicebasedauth.org and confirming one test alert on the owner's phone. Do this one first. Check that the body it posts suits the topic. The page's wording goes to the owner with ^legal-approve.
- [x] Form the operating entity and move accounts into it ^L21 needs:ops,legal who:curt #external done:2026-12-31
  Recommended: a Missouri single-member LLC ($50 online, no annual report).
  Then EIN, business bank account, and Stripe, Cloudflare, Clerk, domains and the DMCA registration in its name.
  Supplies `[LEGAL ENTITY NAME]` for L5–L7.
  Costs, risks and the reserve: `docs/business/`.
  Owner 2026-12-16 (asked in session): confirmed: form the LLC first; legal pages wait for it
  Owner 2026-12-31 (asked in session): CONCURRENT VIRTUAL ENTERPRISES LLC is formed; the EIN, the bank account and moving the accounts are still to do. The rest is ^llc-accounts.
- [ ] Bound what one file can cost: download allowances tied to paid storage ^L22 needs:ops who:curt #external start:2027-07-01
  Prepaid reservations across isolates, capped by the storage reserve; target 2,000/paid GiB-month and a 5,000 minimum where affordable.
  Cache hits consume allowance; exhaustion returns 429; bandwidth purchases prepay counts at ≥ $4/M (now $3/M, ^sku-ceiling).
  **Left:** WAF rule and live acceptance (`todo/cost_safety_cloudflare.md`).
  `docs/cost-safety.md`
  Owner 2026-12-31 (asked in session): HashBin stays an invite-only beta until 2027-07-01; public launch work waits until then.
- [ ] Only invited people can create accounts ^L23 needs:ops who:curt #external due:2027-01-07
  Production sign-up is open to any Google or GitHub account; the beta banner is the only warning.
  **Decision: Clerk's Restricted sign-up mode**, inviting each user; no app-side gate.
  Steps: `todo/clerk_remaining.md` CL16.
  Lift it when the banner comes down (L12).
  Owner 2026-12-31 (asked in session): HashBin stays an invite-only beta until 2027-07-01; public launch work waits until then. The owner sets Clerk's production instance to Restricted this week (Configure, Restrictions); then record both acceptance results in todo/clerk_remaining.md CL16.
- [ ] Money in tally (Phase 2 of ../tally docs/PLAN.md) ^L24 needs:ops who:curt #external start:2027-07-01
  Launch provisioning 2026-12-12: service registered, GitHub `HASHBIN_TALLY_KEY` stored with Keychain backup, production deployed, verified opening credit and matching allowance. Acceptance starts a loopback tally fixture; all 15 API suites, 44 browser tests and 2,500 native funded requests pass. Account moves settle consumption before exposing the replacement profile, and explicit balance reads refresh tally even with a valid cached lease.
  Done in code: every charge meters the user's hashbin allowance in tally, keyed by the linked devicebasedauth.org account (`src/durable-objects/tally.js`, client vendored in `src/vendor/tally/`); credits return unsettled use or come back by tally service credit; deposits and donations answer 410 with tally's top-up URL; Stripe, its webhook and the `stripe` dependency are gone.
  Remaining owner steps: retire legacy Stripe secrets and verify a live paid settlement.
  Prices checked against tally's overhead (tally B8, 2026-12-09): at most 0.23% of a charge, inside the 8% `revenueKept` sets aside; no price changed (`src/services/tally-overhead.test.js`).
  Owner 2026-12-31 (asked in session): HashBin stays an invite-only beta until 2027-07-01; public launch work waits until then.
- [ ] Remove "Unstable Beta — Do not use" banner ^L12 after:L1,L5,L6,L7,L11,L19,L21,L22,L23,L24,legal-approve,llc-accounts
  `frontend/js/banner-config.js`.
  Do last.
- [ ] Read the finished Terms and Privacy pages and approve publishing them ^legal-approve needs:legal who:curt after:L5,L6
  Also confirm the wording of /take-it-down.html (docs/legal-review.md item 8), from ^L19.
- [ ] Get the LLC's EIN, open its bank account, then move Stripe, Cloudflare, Clerk and the domains into its name ^llc-accounts needs:ops,legal who:curt
  Owner 2026-12-31 (asked in session): CONCURRENT VIRTUAL ENTERPRISES LLC is formed; the EIN, the bank account and moving the accounts are still to do. In that order: the EIN is free and the bank needs it. See docs/business/README.md. One set of accounts serves all the sites.

## Soon after launch

- [ ] Production OAuth third-party publishing smoke test ^S7 who:claude
  `done/third_party_publishing.md` "Production Deployment Verification".
  Owner 2026-12-31 (asked in session): agents may do this, production steps included. Limits: at most $25 in total across all repositories, from credit already there; never add money; no test that trips the emergency brake; the owner approves sign-ins. Hand back what only the owner can do.
- [ ] Cap prepaid retention; say what happens to it if HashBin shuts down ^S17 after:L5
  Outstanding retention is capped at 10 years across uploads, extensions, donations and DO enforcement.
  Terms §7A: 30 days' notice of a shutdown, downloads and an account-data copy during it, and a refund of remaining balance; prepaid storage and alias terms past shutdown are not refunded.
  Closing an account without cause refunds the balance (§7).
  **Left:** the legal pages are still drafts (L5).
  `docs/cost-safety.md`
- [ ] Hourly cost monitor and automatic brake ^S20 who:claude
  Hourly GraphQL cost monitor with retry-safe monthly snapshots and 93-day history, completed-month refreshes, sampled per-file counts, $25/$50 alert and brake, monthly kept revenue, the `/admin/costs` page, and export/invoice reconciliation.
  Delivery and reservations fail closed on invalid safety state.
  **Left:** external setup and live evidence in `todo/cost_safety_cloudflare.md` CF1–CF10 and `todo/cost_safety_stripe.md` ST1–ST5.
  Runbook: `docs/cost-safety.md`
  Owner 2026-12-31 (asked in session): send urgent service alerts to one private SubEtha topic that notifies the owner's phone. Agents may set it up, with the owner approving the topic and token at devicebasedauth.org and confirming one test alert on the owner's phone. What is left of CF1-CF6 can be done by API; ask before any new cost. Leave the brake and hard-stop tests, which wait with the public launch.
- [x] Cloudflare usage-based billing notifications ^S21 needs:ops who:curt #external done:2026-12-31
  Check the account's eligibility for Workers/R2/DO usage notifications before configuring thresholds (Cloudflare lists them for Professional-or-higher pay-as-you-go accounts).
  Record any gap and the owner's monitoring or plan decision.
  There is no hard spending cap.
  `todo/cost_safety_cloudflare.md` CF6
  §4.3.1 (AGENTS.md, Deviations): until notifications exist, gate sign-up (L23).
  Owner 2026-12-31 (asked in session): send urgent service alerts to one private SubEtha topic that notifies the owner's phone. Agents may set it up, with the owner approving the topic and token at devicebasedauth.org and confirming one test alert on the owner's phone. The account-wide Cloudflare alert ($10 of usage, by email) and three R2 alerts were seen enabled 2026-12-13 (tally docs/LOSS_MONITORING.md); receiving an email was not tested. An agent should bring the 4.3.1 deviation in AGENTS.md up to date.
- [ ] Cache 256t.us downloads and cut R2 reads per download ^S22 needs:ops who:curt #external start:2027-07-01
  Explicit Cache API (max 1 hour, bounded by expiry), two reads for v2 metadata, legacy markers and serialized availability writes.
  Reservations recheck takedowns every minute.
  Local cache tests pass; regional acceptance remains.
  `docs/decisions/edge_cache.md`.
  Owner 2026-12-31 (asked in session): HashBin stays an invite-only beta until 2027-07-01; public launch work waits until then.
- [ ] devicebasedauth.org device-bound keys and account linking ^S24 who:claude
  Detail moved from STATUS.md: todo/dba_integration_status.md
  Account circle activation in production: set the DBA_API_KEY secret (a funded verifier key of the hashbin.org audience owner), then CIRCLE_ACTIVATION = "on" in wrangler.toml [vars]; off, existing bindings are still enforced and none can be made (DBA B19)
  Owner 2026-12-31 (asked in session): agents may do this, including the production secret and the deploy it needs, with the owner approving each key or setting at devicebasedauth.org. DBA_API_KEY was set in GitHub 2026-12-30; check that it is funded and has scope authorize, then turn CIRCLE_ACTIVATION on.
- [ ] Live acceptance of availability statistics ^S23-live who:curt needs:ops #external start:2027-07-01
  Seen in production: a file exhausting its allowance shows 429s with X-HashBin-Limit-Reason and Link, and its counts on info.html#availability; optionally give the zone WAF rate rule a custom body linking there (CF5). todo/availability_stats.md Phase 6.
  Owner 2026-12-31 (asked in session): HashBin stays an invite-only beta until 2027-07-01; public launch work waits until then.

## Backlog

- [x] SubEtha releases its diagnostics client (its ^diag-client) ^diag-ready who:subetha #external done:2026-12-27
  SubEtha's client is on its main and live, 2026-12-23
  Finished in subetha as ^diag-client on 2026-12-23 (tasklines audit --fix)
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
  - [ ] Publish hashbin-sdk to npm (npm run build:npm-sdk, then npm publish dist/npm/hashbin-sdk) ^B3-publish who:curt needs:secrets start:2027-07-01
    Owner 2026-12-31 (asked in session): put off to 2027-07-01, since it waits on other work or a public launch. Agents may do the work it waits for before then. The name was free on npm that day; if someone takes it, tell the owner.
- [ ] Append-only event log to R2 for every state change (Decision #15, RPO ≤1h) ^B8
  Deferred by the L10 decision
- [ ] Funded downloads: no 429 for accounts and keys with download budget left ^B11 needs:ops who:curt #external start:2027-07-01
  Done in code: account, key and grant budgets; serialized prepaid leases; scoped OAuth; signed links; revocable browser sessions; protected paths; brake bypass and hard stop; an ordered accounting outbox; cost monitoring.
  Unit tests and the native two-Worker acceptance (`npm run test:funded:local`) gate deployment.
  **Left:** WAF rule and live acceptance in `todo/cost_safety_cloudflare.md`; Stripe items in `todo/cost_safety_stripe.md`.
  `todo/funded_downloads.md`
  Owner 2026-12-31 (asked in session): HashBin stays an invite-only beta until 2027-07-01; public launch work waits until then.
- [/] Browser client safety: no JavaScript-readable tokens on shared origins, CID-verifying SDK, hosted per-save approval ^B13
  Deployed on hashbin.org: hosted per-save approval, DPoP allowances, CID-verifying SDK, refresh-token reuse detection and client binding, upload price ceilings, shared-origin acknowledgment, per-grant activity and revoke-all, versioned SDK with SRI, and guidance.
  First-party editors moved to their own origins: `pages`, `python`, `manim`, `gnuplot`, `sheets`, `modl`, `diagram`, `upload`, `textpad`, `audio`, `r`, `livelier`, `apptron`, `gripeline` and `slides` on `*.hashbin.page`, with the Pages preview on `pages.hashbin.us`; each has a canonical callback, response policies and safe draft recovery.
  **Left:** live Clerk sign-in in Safari and Firefox.
  `docs/owned-app-hosting.md`, `todo/browser_client_safety.md`
  - [ ] Live Clerk sign-in checks in Safari and Firefox ^B13-browsers who:claude
    Owner 2026-12-31 (asked in session): agents may run this as a guided session with the owner present. Limits: the owner starts the session, signs in, approves, accepts any terms and makes any key personally; agents never type passwords or add money; it shares the $25 total agreed for live checks. Where an agent can't click (Firefox, Safari), read the steps out and record the results.
  - [x] Isolate the Gnuplot editor's worker ^B13-gnuplot done:2026-12-14
    Gnuplot runs its WASM engine in createSandbox({ origin: 'opaque' }) since 2026-10-30 (GnuPlotOnline src/gnuplot-sandbox.js); live checkApp on gnuplot.hashbin.page 2026-12-14 shows no worker-origin advisory
  Gnuplot's worker advisory is gone (engine in the opaque SDK sandbox); left: live Clerk sign-in in Safari and Firefox.
- [/] Security notes and case studies: published record of problems, detection, demonstration and fixes; HashBin-first remedies ^B14
  Security notes SN-2026-001–009 and the app safety checks are published.
  The hosted sandbox runs on `hashbin.app` with registry controls, a 20k/day app cap, a $5/month brake and SDK v0.4.0; Python Online's opt-in persistent home passes live persistence and isolation checks.
  **Left:** runtime pins, PSL eligibility (`hashbin.app` expires 2027-10-28), Firefox restart and Safari retention measurements.
  H6 customer hosting is planned.
  `docs/hosted-run-origin.md`, `todo/hosted_run_origin.md`, `todo/app_hosting.md`, `todo/security_case_studies.md`
  - [ ] Pin the hosted runtimes ^B14-pins who:claude
    Prepared 2026-12-14: hashes in workers/run-origin/pins/, pin-runtime --dry-run verified Pyodide 314.0.7 core (13.5 MB, 8¢ for 120 months). Waits on the owner: publish.mjs authorize, then the pin command in docs/hosted-run-origin.md; then PythonOnline loads the core from /r/.
    Owner 2026-12-31 (asked in session): agents may do this, production steps included. Limits: at most $25 in total across all repositories, from credit already there; never add money; no test that trips the emergency brake; the owner approves sign-ins. Hand back what only the owner can do.
  - [ ] Check hashbin.app's Public Suffix List eligibility ^B14-psl who:claude
    Owner 2026-12-31 (asked in session): agents may do this, production steps included. Limits: at most $25 in total across all repositories, from credit already there; never add money; no test that trips the emergency brake; the owner approves sign-ins. Hand back what only the owner can do.
  - [-] Measure Firefox restart and Safari retention ^B14-measure who:curt
    Owner 2026-12-31 (asked in session): close the small device checks and say in the docs what has not been tried on real hardware. A bug report reopens it.
- [ ] Automate the production deployment checklist ^B15 needs:ops who:curt #external start:2027-07-01
  Deploy CI gates on the audit and all local acceptance suites, checks required secrets and live key modes before any Cloudflare write, and runs `npm run verify:production` (health, commit/HTML consistency, content health, auth and webhook refusals, HTTPS redirects, security headers, hosted-origin security); the smoke workflow runs it every six hours.
  **Left (owner):** provider and legal acceptance, deleting retired secrets, live browser checks and production backup evidence (`todo/deployment_checklist.md`).
  Owner 2026-12-31 (asked in session): HashBin stays an invite-only beta until 2027-07-01; public launch work waits until then.
- [x] Dedicated page for a developer's apps, with search, sorting and filters ^B16 needs:review who:curt done:2026-12-31
  `/developers/apps` lists every app with search, sorting and filters kept in the URL, and expands a row for edit, hosted sandbox, safety check and delete; `/developers` keeps registration, counts and the five latest apps.
  **Left:** a look with real apps.
  Owner 2026-12-31 (asked in session): close the small device checks and say in the docs what has not been tried on real hardware. A bug report reopens it. Built; the look with real apps was not done.
- [ ] Opaque DOM execution in the browser SDK ^B20 who:claude
  SDK v0.6.0 with opt-in `execution: 'frame'` (opaque origin, private message port, parent fetch proxy) is live at `/sdk/v0.6.0/` with matching integrity hashes.
  Fragment Kit v0.4.4 vendors it, and Slidev Online is deployed on `slides.hashbin.page` with that kit.
  **Left:** live acceptance of DOM mode in Slidev Online; Slidev's own fidelity and performance gates are tracked in its repository.
  `todo/opaque_dom_sandbox.md`
  Owner 2026-12-31 (asked in session): agents may do this, production steps included. Limits: at most $25 in total across all repositories, from credit already there; never add money; no test that trips the emergency brake; the owner approves sign-ins. Hand back what only the owner can do.
- [/] Joined accounts with DBA ^B22
  The code is done on all sites (DBA B11). Plan: `../device-based-auth/todo/joined_accounts.md`.
  **Left**: production setup (^B22-events-live here, ^B3-events-live in cronly, ^site-events-live in subetha), and J4 transfers, which wait on DBA D19 (legal).
  History: [task notes](todo/task_notes.md).
  - [ ] Turn on HashBin's site events in production (joined accounts J7) ^B22-events-live who:claude
    node scripts/generate-site-event-keys.mjs | gh secret set SITE_EVENT_KEYS --repo curtcox/hashbin.org; set DBA_EVENTS_KEY (DBA key, scope events:issue, hashbin.org audience); push to deploy; as DBA operator set the hashbin.org audience revocation_webhook to https://hashbin.org/api/dba/events; check /.well-known/jwks.json has a key, then one consented content.published reaches subetha. docs/site-events.md
    Owner 2026-12-31 (asked in session): agents may do this, including the production secret and the deploy it needs, with the owner approving each key or setting at devicebasedauth.org. Make the key with `dba keys create` piped straight into the secret, as subetha scripts/dba-key.mjs does; never show or save it. Hand back what cannot be done that way, saying what was tried.
- [/] Vendor integrations with DBA (devicebasedauth.org B17) ^B23
  Detail moved from STATUS.md: todo/dba_vendor_integrations_status.md
  - [ ] Set STEPS_KEYS_SECRET and DBA_MODERATION_KEY in production ^B23-secrets who:claude
    Owner 2026-12-31 (asked in session): agents may do this, including the production secret and the deploy it needs, with the owner approving each key or setting at devicebasedauth.org. Make the key with `dba keys create` piped straight into the secret, as subetha scripts/dba-key.mjs does; never show or save it. Hand back what cannot be done that way, saying what was tried. STEPS_KEYS_SECRET is a random string: make it once and never change it.
- [ ] Self-hosted 256t content with fallback in the browser SDK ^B24 who:claude
  SDK v0.7.0 adds `selfHosted` (`256t-self-hosted/v1` manifest or CID list) to `createClient`, plus `retrieveContent()` without a client: listed CIDs load from the site first and fall back to `contentBaseUrl` on a miss, error or CID mismatch.
  Deployed: live `/sdk/v0.7.0/hashbin.js` matches its SRI (2026-12-08).
  Fragment Kit v0.8.1 vendors it and reads the same manifest format; All twelve Fragment Kit editors are live on it, including Python Online, which self-hosts its gallery's 13 CIDs (2026-12-08).
  **Left:** canonical `*.hashbin.page` origins not restaged.
  `frontend/docs/sdk.html#self-hosted`
  Owner 2026-12-31 (asked in session): agents may do this, production steps included. Limits: at most $25 in total across all repositories, from credit already there; never add money; no test that trips the emergency brake; the owner approves sign-ins. Hand back what only the owner can do.
- [ ] Agents can register apps by REST and MCP, without a browser ^B25 needs:js
  `POST /api/developers/apps` refuses every delegated credential and `/mcp` has no app tools, so registering Todo (2026-12-11) needed the owner's browser.
  Plan: an `apps:register` scope limited to origins the owner names, an `apps:read` scope, `register_app` and `list_apps` tools, a command-line script, and a check for other browser-only gaps.
  **Needs:** owner decisions D1–D5, chiefly changing the "never delegable" rule.
  `todo/agent_app_registration.md`
  Owner 2026-12-16 (asked in session): D1-D5 accepted as recommended in todo/agent_app_registration.md
  - [x] MCP tools for the gaps in docs/mcp-coverage.md (balance history, availability, extend, rate-limit purchase, global alias value, suppliers) ^mcp-gaps needs:js who:claude done:2026-12-19
    Rows marked gap in docs/mcp-coverage.md; each tool runs its route via invokeRoute like the others, paid ones with a dryRun quote
    Seven tools in src/api/mcp-account-tools.js (balance_history, list_availability, extend_content, buy_download_allowance, get_alias, set_global_alias, list_suppliers); paid ones quote by dry run; no gap rows left in docs/mcp-coverage.md; tests src/api/mcp-account-tools.test.js
  - [ ] Check agent app registration in production ^B25-prod who:claude
    Make a key on /api-keys-create.html with apps:register (and apps:read) and the app's origin; then HASHBIN_API_KEY=… node scripts/register-app.mjs --name Test --redirect https://<origin>/ prints a client ID, the same again with existing, and a page on that origin saves with it. MCP register_app with the same key does the same; another origin answers 403 app_origin_not_allowed. Delete the test app on /developers/apps.
    Owner 2026-12-31 (asked in session): agents may do this, including the production secret and the deploy it needs, with the owner approving each key or setting at devicebasedauth.org. Make the key with `dba keys create` piped straight into the secret, as subetha scripts/dba-key.mjs does; never show or save it. Hand back what cannot be done that way, saying what was tried.
  - [x] devicebasedauth.org copies HashBin's new MCP catalog (list_apps, register_app and the ^mcp-gaps tools) and offers hashbin:apps:read when connecting a client ^dba-apps-catalog who:curt #external done:2026-12-31
    Copy frontend/mcp/tools.json into DBA's spec/tools/. DBA must not offer apps:register until a DBA grant can carry app_origins (HashBin leaves it out of DBA_ACTIONS).
    Built in device-based-auth 2026-12-28 at the owner's request: the catalog is copied and DBA offers apps:read, and apps:register with the origins as the grant's resources (src/auth/dba-app-origins.js). Left to the owner to tick
    Owner 2026-12-31 (asked in session): tick it. Built in device-based-auth 2026-12-28.
  Built 2026-12-18: apps:read/apps:register + app_origins caveat, safe retries, 100-app limit, agent-browser exception, key form/consent/dashboard UI, MCP list_apps/register_app, scripts/register-app.mjs, docs/mcp-coverage.md; tests in src/api/developer-apps.test.js. Left: ^B25-prod (owner), ^dba-apps-catalog, ^mcp-gaps
- [x] Publish DBA domain proofs for HashBin-managed hostnames through REST ^dba-domain-proof needs:js,docs,tests who:claude done:2026-12-18
  For supported HashBin-managed origins, provide authenticated REST operations to publish, inspect and remove the DBA proof at the exact hostname’s /.well-known/devicebasedauth.json. Use the existing host-ownership and deployment boundaries, and keep the proof separate from ordinary content or aliases. Consider an MCP wrapper with the same permissions. Coordinate the contract with curtcox/device-based-auth ^dba-domain-proof.
  Update OpenAPI, the API reference, the DBA integration and applicable hosting/operator guides, and MCP tool docs if exposed. Include an executable publish, verify and remove example. Test unauthorized and cross-host writes, public delivery on the exact HTTPS host, retry and cleanup.
  Operator PUT/GET/DELETE publisher + public well-known document; unit tests pass, and DBA's joined check verified REST and MCP publish/cleanup on the local Worker
- [x] AI host entries with current OpenAI models before GPT-4.1/4o retire 2027-01-14 ^ai-host-models-2027 who:claude done:2026-12-13
  Follows ^B19; plan in `docs/ai-host.md`.
  Four new `-2026-12` entries (same kits and origins): gpt-4.1-mini and gpt-4o-mini → gpt-6-luna, gpt-4.1 → gpt-6.2-sol. Local stage verified published pins and kept all 380 live assets; fleet browser checks pass in Chromium and WebKit for new and legacy entries (local Firefox would not launch).
- [ ] Deploy the -2026-12 AI host entries and move editors to them before 2027-01-14 ^ai-host-models-2027-deploy who:claude after:ai-host-models-2027 due:2027-01-13
  Dispatch `deploy-ai-host.yml`, verify per `docs/ai-host.md`, then point each editor at its new entry path and the new model refs. Consider a kit release that sends `reasoning_effort` (the GPT-6 models reason by default).
  - [ ] Publish Notebook Online at notebook.hashbin.page ^notebook-deploy who:claude after:ai-host-models-2027
    Dispatch deploy-ai-host.yml first (it also publishes the -2026-12 entries), then deploy-owned-apps.yml with app=notebook, then run node scripts/verify-owned-apps.mjs.
    Owner 2026-12-31 (asked in session): agents may do this, production steps included. Limits: at most $25 in total across all repositories, from credit already there; never add money; no test that trips the emergency brake; the owner approves sign-ins. Hand back what only the owner can do.
  Owner 2026-12-31 (asked in session): agents may do this, production steps included. Limits: at most $25 in total across all repositories, from credit already there; never add money; no test that trips the emergency brake; the owner approves sign-ins. Hand back what only the owner can do.
  GitHub asks the owner to approve the ai-host-production deployment. The old models retire 2027-01-14.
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
- [ ] Renew @example-home, @example-todo and @example-for-sale, and extend their five files, before 2027-12-28 ^alias-examples-renew who:curt start:2027-12-01
  The live examples of /docs/aliases (examples/aliases/README.md): 3 names at $1.00 a year; auto-renew in the dashboard covers the names, not the files
- [ ] Emit app-specific draft migration scripts ^app-scoped-migration who:claude needs:js,tests,docs
  Start with Gnuplot Online. Keep HashBin as the generator and preserve legacy draft restore. See todo/app_scoped_migration.md.
- [ ] Prepare and test the 2026-10-28 Workers compatibility date ^compat-date-update who:claude needs:js,tests,docs after:compat-date
  Review newly enabled flags and verify the main and 256t-content Workers before release. See todo/worker_compatibility_date.md.
- [ ] Prepare the Clerk backend SDK v3 upgrade ^clerk-3-upgrade who:claude needs:js,tests,docs after:clerk-3
  Keep this separate from the Workers compatibility update. Coordinate live Google and GitHub sign-in checks with Curt for the release. See todo/clerk_backend_v3.md.

## Ecosystem principles

One task per declared deviation's plan (AGENTS.md, "Deviations"). When a task is done, remove
its deviation from AGENTS.md in the same commit. Billing notifications (§4.3.1) are `^S21`.

- [ ] Dated price review records and published aggregate books ^reviews-and-books
  §4.3.4, §4.3.5. There are no published books and no records of quarterly price reviews.
  - [ ] Keep dated price review records under docs/business/ ^review-log who:claude start:2027-01-25
    Owner 2026-12-31 (asked in session): agents do the monthly bookkeeping from one bill the owner downloads (tally ^monthly-bills, from 2027-01-25). Ask the owner before any price changes. Never commit the bill itself.
  - [x] Publish aggregate books ^published-books done:2026-12-13
    GET /v1/books (hashbin-books/1: 12 months of revenue, kept share, metered costs without double-counted Stripe fees, fixed costs, surplus, margin; cached an hour per edge) and /books.html; reserve held left to ^review-log
- [ ] Register hashbin:account in DBA's hashbin.org catalog (gates required) and confirm DBA bills the login price to the operator ^dba-account-catalog who:claude
  Needed for step-up device grants (done/dba_only_accounts.md, Operator steps). HashBin already refuses hashbin:account offline and requires an answered gate.
  Owner 2026-12-31 (asked in session): agents may do this, including the production secret and the deploy it needs, with the owner approving each key or setting at devicebasedauth.org. Confirm from the account's own transactions that the operator is billed the login price.
- [ ] Live acceptance of automatic dispute decisions ^B2-live after:B2 who:curt needs:ops #external start:2027-07-01
  With DBA_MODERATION_KEY able to pay for Claude (DBA operator payer, or a Claude link with DISPUTE_REVIEW_PAYER=link), file a text harassment report in production: expect tier decisions on /disputes/view.html within a minute and a dispute_tier_decision log entry; then appeal it. docs/dispute-decisions.md
  Owner 2026-12-31 (asked in session): HashBin stays an invite-only beta until 2027-07-01; public launch work waits until then.
- [ ] Email notices for dispute messages ^B1-email after:B1 needs:js #external
  Pick an email provider; then mail the uploader (account email) and the reporter (contact email on the report) when the other side writes, without revealing either address. In-app notices exist: GET /api/account/dispute-messages.
  Owner 2026-12-16 (asked in session): Amazon SES, as DBA uses
  - [ ] Verify hashbin.org in Amazon SES and store its sending key ^B1-ses needs:ops,secrets who:curt #external start:2027-07-01
    Owner 2026-12-31 (asked in session): set up Amazon SES for devicebasedauth.org only for now; the other sites wait until 2027-07-01.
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
- [x] Decide whether to raise the Workers compatibility date from 2024-12-01 ^compat-date who:curt needs:decide done:2026-12-29
  The main and 256t-content Workers run on 2024-12-01 behavior; run-origin is on 2026-10-28. Raising it changes production runtime behavior, so each default it turns on needs reading first. Claude can prepare it: wrangler.toml, wrangler.local.toml and workers/256t-content must match
  Curt chose “Prepare and test a move to 2026-10-28 before release.”
- [x] Decide when to move @clerk/backend from 2 to 3 ^clerk-3 who:curt needs:decide done:2026-12-29
  Only src/providers/sign-in uses it, but it verifies live sign-in, which the local suites cannot exercise: someone must sign in with Google and GitHub after the deploy
  Curt chose “Prepare the Clerk upgrade separately and coordinate both live sign-in checks.”
- [x] Sell an upload without the 100 included downloads ^bare-upload needs:js,docs who:claude done:2026-12-25
  Owner 2026-12-25 (asked in session): add it; cronly stores definitions with it (cronly todo/hashbin_storage.md). include_downloads=false on POST /api/content, 76 µ$ plus storage. Downloads then need bandwidth bought for the file, or a requester who pays.
  include_downloads=false on POST /api/content and in /api/payments/calculate; SKU upload_without_downloads, 76 µ$ plus storage (docs/business/prices.md). Uploads in parts, operations, /extend and publishing keep the downloads.
- [ ] Say in the docs what has not been tried on real hardware: how long Firefox keeps stored data after a restart, and Safari after seven days ^untested-hardware who:claude needs:docs
  Owner 2026-12-31 (asked in session): close the small device checks and say in the docs what has not been tried on real hardware. A bug report reopens it.
