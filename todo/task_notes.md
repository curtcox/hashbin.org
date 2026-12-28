# Notes on finished work

Notes moved out of [TASKS.md](../TASKS.md) on 2026-12-28, as they were, so that the list says only what is left.

## ^B22

- J1: `/api/dba/summary` (balance:read) normalizes cents to µ$, read-only service opt-in creates no device record, and history records the joined-view actor.
- Owner approved 1¢ per refresh pending a µ$ meter (2026-11-29).
- Price-floor check covers the bounded scan.
- Generated build-report suites are excluded from unit discovery.
- Month history reads are bounded; oversized histories fail explicitly.
- Deployed service opt-in is advertised explicitly.
- J8 discovery, generated OpenAPI/llms.txt and an authenticated MCP balance tool are published (exact routes plus documented regex patterns).
- Further phases: `../device-based-auth/todo/joined_accounts.md`.
- B11/J5 joined-account follow-up: current-month DBA spending records are never evicted to make room for a new credential.
- At the 100-record bound, new spenders are refused until a counter resets or a zero-spend slot can be reused.
- This prevents evicted credentials regaining their monthly allowance.
- B11/J5: paid summaries return filtered current-month per-credential µ$ spending (maximum 32 IDs), and discovery advertises credential_spend_version 1.
- Existing shell tests now follow request-aware upload authentication and include the full receipt object when checking its fields.
- B11/J5 readiness: discovery advertises credential_spend_covers_recurring because later alias renewals/offers use the stored DBA spender, current-month counters are retained, and credential status/expiry/caps are rechecked before a later debit.
- Foreground read maps alone are insufficient for composite budget consent.
- Code done on all sites (DBA B11). Left: production setup (B22-events-live here, cronly ^B3-events-live, subetha ^site-events-live; each repo has scripts/generate-site-event-keys.mjs) and J4 transfers, which wait on DBA D19 (legal).
