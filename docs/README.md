# Documentation index

Project status is in [`../TASKS.md`](../TASKS.md); repository conventions for agents and
contributors are in [`../AGENTS.md`](../AGENTS.md). Open plans live in [`../todo/`](../todo/),
finished ones in [`../done/`](../done/).

## Building on HashBin

| Doc | What it covers |
|-----|----------------|
| [API.md](API.md) | REST API reference: a generated index of every route and its access, then content, auth, payments, OAuth details |
| [dispute-decisions.md](dispute-decisions.md) | How disputes are decided in three tiers (rules, AI review, owner), appeals, uploader–reporter messages, and the settings |
| [bulk-operations.md](bulk-operations.md) | `POST /api/bulk`: several extend, info and delete operations in one request |
| [Protocol spec](../spec/protocol.md) | Upload, retention, Publish approval and aliases, with conformance vectors any server can run |
| [funded-downloads-api.md](funded-downloads-api.md) | Funded downloads on 256t.us: budget, signed-link and session endpoints, headers |
| [Alias guide](../frontend/docs/aliases.html) | Global/personal names, home-page publishing, a todo app with named backups, content-host limits and security |
| [Shared aliases](shared-aliases.md) | Saving only over the version you started from, and inviting other accounts to a personal alias |
| [browser-client-safety.md](browser-client-safety.md) | Browser save flows (hosted approval, DPoP allowances), token lifetimes, shared origins, SRI, migration |
| [account-export.md](account-export.md) | `GET /api/account/export`: the self-serve `hashbin-account-export/1` export of everything held for an account |
| [api-keys-setup.md](api-keys-setup.md) | Scoped `hbk_` API keys and their caveats |
| [mcp-coverage.md](mcp-coverage.md) | Which account routes have an MCP tool, and why the others don't |
| [developer-apps-api.md](developer-apps-api.md) | Registering and managing OAuth apps, including by an API key or app grant (`apps:register`) |
| [devicebasedauth.md](devicebasedauth.md) | devicebasedauth.org device-bound credentials: linking, scopes, device sessions, gated grants, downloads, revocation, routes and setup |
| [dba-domain-proof.md](dba-domain-proof.md) | Publishing and removing devicebasedauth.org domain ownership proofs at `/.well-known/devicebasedauth.json` with the operator key |
| [imports.md](imports.md) | Imports: a file from GitHub, OneDrive/SharePoint or Google Drive at a fixed version, with devicebasedauth.org's statement of where it came from |
| [publish-steps.md](publish-steps.md) | Publish steps: summaries, alt text, translations and keywords written by a model on the publisher's own devicebasedauth.org account |
| [provenance.md](provenance.md) | Provenance: devicebasedauth.org statements of where content came from (GitHub Actions, commits, Claude, Drive, …), shown on the content page |
| [api-rate-limiting.md](api-rate-limiting.md) | Buying extra downloads for a file (the rate-limit purchase API) |
| [publishing-from-the-command-line.md](publishing-from-the-command-line.md) | `scripts/publish.mjs`: publish files through a scoped OAuth grant |

The public site has user-facing versions of several of these under `frontend/docs/`
(served at `https://hashbin.org/docs/`), including the SDK guide and security notes.

## Running it locally

| Doc | What it covers |
|-----|----------------|
| [local-development.md](local-development.md) | `npm run dev:local`: everything offline, local sign-in and payments |

## Deploying and operating

| Doc | What it covers |
|-----|----------------|
| [Production checklist](../todo/deployment_checklist.md) | Repeatable deploy/rollback checks, automated gates and remaining owner acceptance |
| [deployment.md](deployment.md) | Deploying a fork: Cloudflare, GitHub secrets, custom domains |
| [frontend-deployment.md](frontend-deployment.md) | How the static frontend ships with the Worker; Clerk setup |
| [payments-setup.md](payments-setup.md) | Money in tally: registering hashbin, its key, opening balances |
| [health.md](health.md) | `/health` checks and what each status means |
| [problem-reports.md](problem-reports.md) | "Report a problem": what a report holds and how an operator turns it on |
| [git-sha-verification.md](git-sha-verification.md) | How deploys embed and verify the git SHA |
| [ADMIN_SYSTEM.md](ADMIN_SYSTEM.md) | Admin sign-in, scoped `hba_` admin keys, admin API, moderation runbook |
| [backup-and-restore.md](backup-and-restore.md) | Nightly metadata snapshots and restore |
| [cost-safety.md](cost-safety.md) | Cost policy, download allowances, monitor and brake, invoice reconciliation |
| [hosted-run-origin.md](hosted-run-origin.md) | Operating the `hashbin.app` hosted sandbox origin |
| [owned-app-hosting.md](owned-app-hosting.md) | First-party editors on `hashbin.page`, previews on `hashbin.us`, releases and draft recovery |
| [github-pages-setup.md](github-pages-setup.md) | The build report published to GitHub Pages |

Setup checklists for hashbin.org itself are in `todo/deployment_setup.md`,
`todo/cost_safety_cloudflare.md`, `todo/cost_safety_stripe.md` and `todo/clerk_remaining.md`.

## Decisions, business and legal

| Doc | What it covers |
|-----|----------------|
| [decisions/edge_cache.md](decisions/edge_cache.md) | Why 256t.us uses explicit edge caching with prepaid enforcement |
| [business/README.md](business/README.md) | Opening to the public at low risk: costs, reserve, pricing floor, entity and insurance |
| [legal-review.md](legal-review.md) | Review checklist for the draft Terms, Privacy and DMCA pages |
| [video-series/README.md](video-series/README.md) | Explainer video scripts and render pipeline |

`hosted-run-origin-measurements.json` holds the browser measurements behind `hosted-run-origin.md`.
