# Completed Plans

Plans in this directory are finished. They're kept for design history and implementation detail.

- Current project status and remaining work: [`../TASKS.md`](../TASKS.md)
- Active plans: [`../todo/`](../todo/)

When a plan in `todo/` is fully implemented, move it here (`git mv todo/x.md done/x.md`),
update any links to it, and update its task in `TASKS.md` in the same commit.

Content lifecycle docs: start with `content_lifecycle_complete.md`.

## What's done

The backend for each of these is implemented and covered by unit tests (`npm run test:unit`),
Playwright browser tests and the local API suites. "Done" means implemented, not tested in
production with live credentials (that's L11).

| Area | Plan(s) |
|------|---------|
| Infrastructure, CI/CD, health checks, build reports | `site_creation.md`, `deployment_validation.md`, `health_validation.md`, `only_production.md` |
| 256t addressing, upload, download, inline content, range requests | `upload.md`, `download.md`, `download_extended.md` |
| Content served from a separate origin (`256t.us`) | `content_domain_separation.md` |
| Clerk auth, API keys (backend and UI), account deletion with 2FA | `user_authorization.md`, `api_keys.md`, `key_management_ui.md`, `account_management.md`, `login.md` |
| Stripe deposits, balance, pricing, transaction history | `payments.md`, `stripe.md`, `add_to_balance.md`, `user_transaction_history.md` |
| Personal/global CID aliases, paid renewal, marketplace and moderation | `aliases.md` |
| Download allowance purchases (originally per-content MTBR, now prepaid counts; see B9) | `content_rate_limit.md`, `content_rate_limit_ui.md` |
| Expiration cron job, deletion records, public deletion API | `content_lifecycle_complete.md` |
| Dispute and deletion backend, admin moderation API | `todo/content_moderation.md` (Phases 1–5) |
| Admin stats, alerts, audit log, cost tracking | `system_management.md`, `track_and_predict_expenses.md` |
| OAuth 2.0 + PKCE third-party publishing, hosted SDK, developer console | `third_party_publishing.md` |
| Navigation, site map, docs pages, public records page | `navigation_discoverability.md`, `frontend_ui.md` |
| Fully local development mode and local API test suites | `running_fully_local.md`, `local_API_tests.md` |

This table moved here from STATUS.md when work tracking moved to `TASKS.md` (2026-12-12).

`history/` holds implementation write-ups that used to sit in the repository root and `docs/`.
They describe the code as it was when written; check `TASKS.md` and the code before relying on them.
