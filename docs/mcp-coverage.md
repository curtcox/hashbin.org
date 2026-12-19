# What an agent can reach by MCP

Every API route an account holder can use (`/api/admin/*`, public routes and `/mcp` itself
aside) with the MCP tool that covers it, or why it has none. `src/api/mcp-coverage.test.js` fails
when a route is missing here, a row names a route that no longer exists, or a tool does not exist,
so a new route needs a decision (task B25 Phase 4, [agent_app_registration.md](../todo/agent_app_registration.md)).

Reasons, by code:

- **credential**: makes or changes a credential, grant, budget or sign-in method. Stays with the
  owner's own sign-in by design (`ACCOUNT_SESSION`, PRINCIPLES.md delegation).
- **browser**: needs a person on a page: an OAuth or payment popup, hosted per-save approval, or
  a link flow with another site.
- **account**: manages the account itself (settings, export, sessions, revoking access, ending the
  account). Done on the account pages; an agent has no need of it.
- **rest**: binary or multi-step work an agent does better over REST with the same scope (uploads
  in parts, bulk operations, provenance, publish steps, imports).
- **market**: buying, renewing and trading aliases stays outside MCP (decided with the B23 tools).
- **dispute**: dispute threads are between people.
- **gap**: worth a tool, not yet built. Add a task for it in TASKS.md (the first set was `^mcp-gaps`).

| Method | Route | Covered by |
|---|---|---|
| GET | /api/account/circle/([0-9a-f-]{36}) | browser |
| GET | /api/account/circle/([0-9a-f-]{36})/review | browser |
| POST | /api/account/circle/([0-9a-f-]{36})/check | browser |
| GET | /api/account/circle | browser |
| POST | /api/account/circle/prepare | credential |
| POST | /api/account/circle/activate | credential |
| POST | /api/account/circle/check | browser |
| POST | /api/bulk | rest |
| POST | /api/aliases/([^/]+)/(claim\|renew\|buy) | market |
| PUT | /api/aliases/([^/]+)/value | tool: set_global_alias |
| PATCH | /api/aliases/([^/]+) | market |
| PUT,DELETE | /api/aliases/([^/]+)/listing | market |
| GET | /api/aliases/([^/]+)/offers | market |
| POST | /api/aliases/([^/]+)/offers | market |
| DELETE | /api/aliases/([^/]+)/offers/([^/]+) | market |
| POST | /api/aliases/([^/]+)/offers/([^/]+)/(accept\|decline) | market |
| GET | /api/user/aliases | tool: list_aliases |
| POST | /api/user/aliases/personal | market |
| POST | /api/user/aliases/personal/([^/]+)/renew | market |
| PUT,PATCH,DELETE | /api/user/aliases/personal/([^/]+) | tool: set_alias |
| GET | /api/user/aliases/personal/([^/]+) | tool: get_alias |
| POST | /api/user/aliases/personal/([^/]+)/invites | account |
| DELETE | /api/user/aliases/personal/([^/]+)/members/([^/]+) | account |
| POST | /api/user/aliases/joined | account |
| GET,PUT | /api/downloads/budget | credential |
| PUT | /api/(auth/apikeys\|oauth/grants\|auth/dba/credentials)/[^/]+/download-budget | credential |
| GET,DELETE | /api/downloads/sessions | account |
| POST | /api/downloads/session | credential |
| POST | /api/downloads/sign | rest |
| GET | /api/auth/session | account |
| POST | /api/auth/logout | account |
| POST | /api/auth/link | credential |
| POST | /api/auth/apikeys | credential |
| GET | /api/auth/apikeys | account |
| DELETE | /api/auth/apikeys/([^/]+) | account |
| PATCH | /api/auth/apikeys/([^/]+) | credential |
| DELETE | /api/auth/account | account |
| GET | /api/auth/dba/link | account |
| DELETE | /api/auth/dba/link | credential |
| POST | /api/auth/dba/link/start | browser |
| POST | /api/auth/dba/link/finish | browser |
| GET | /api/auth/dba/credentials | account |
| GET | /api/account/sign-in-methods | account |
| PUT | /api/account/sign-in-methods | credential |
| POST | /api/developers/apps | tool: register_app |
| GET | /api/developers/apps | tool: list_apps |
| GET | /api/developers/origins/warnings | credential |
| GET,PUT | /api/developers/apps/([^/]+)/run | credential |
| GET | /api/developers/apps/([^/]+)/safety | account |
| POST | /api/developers/apps/([^/]+)/safety | account |
| PATCH | /api/developers/apps/([^/]+) | credential |
| DELETE | /api/developers/apps/([^/]+) | account |
| POST | /api/publish | browser |
| POST | /oauth/authorize | credential |
| GET | /api/account/settings | account |
| GET | /api/account/export | account |
| PATCH | /api/account/settings | account |
| DELETE | /api/account/authorizations | account |
| GET | /api/account/authorizations | account |
| DELETE | /api/account/authorizations/([^/]+) | account |
| PATCH | /api/account/authorizations/([^/]+) | credential |
| GET | /api/dba/summary | tool: balance |
| GET | /api/balance | tool: balance |
| GET | /api/balance/history | tool: balance_history |
| POST | /api/balance/deposit | browser |
| POST | /api/balance/dev-deposit | account |
| POST | /api/content | tool: publish |
| POST | /api/content/([^/]+)/operations/([^/]+) | rest |
| GET | /api/content/([^/]+)/operations/([^/]+) | rest |
| POST | /api/content/([^/]+)/upload | rest |
| POST | /api/uploads | rest |
| POST | /api/uploads/([^/]+)/(parts/[0-9]+\|complete\|abort) | rest |
| POST | /api/content/rate-limit/purchase | tool: buy_download_allowance |
| POST | /api/content/([^/]+)/disputes/appeal | dispute |
| GET | /api/content/([^/]+)/disputes/(disp_[A-Za-z0-9-]+)/messages | dispute |
| POST | /api/content/([^/]+)/disputes/(disp_[A-Za-z0-9-]+)/messages | dispute |
| POST | /api/content/([^/]+)/extend | tool: extend_content |
| DELETE | /api/content/([^/]+) | tool: delete_content |
| GET | /api/user/uploads | tool: list_uploads |
| GET | /api/user/availability | tool: list_availability |
| GET | /api/steps | rest |
| PUT | /api/steps | credential |
| POST | /api/steps/finish | credential |
| DELETE | /api/steps | account |
| POST | /api/content/([^/]+)/steps | rest |
| GET | /api/imports | rest |
| PUT | /api/imports/(github\|microsoft\|google) | browser |
| POST | /api/imports/(github\|microsoft\|google)/finish | browser |
| DELETE | /api/imports/(github\|microsoft\|google) | account |
| POST | /api/imports/(github\|microsoft\|google)/run | rest |
| POST | /api/imports/(github\|microsoft\|google)/publish-back | rest |
| GET | /api/living | rest |
| POST | /api/living | credential |
| DELETE | /api/living/([^/]+) | account |
| POST | /api/living/([^/]+)/run | rest |
| GET | /api/imports/syncs | rest |
| POST | /api/imports/(github\|microsoft\|google)/syncs | credential |
| DELETE | /api/imports/syncs/([^/]+) | account |
| POST | /api/content/([^/]+)/provenance | rest |
| DELETE | /api/content/([^/]+)/provenance/(prv_[0-9A-Z]{16}) | rest |
| GET | /api/account/dispute-messages | dispute |
| POST | /api/suppliers | rest |
| GET | /api/suppliers | tool: list_suppliers |
| DELETE | /api/suppliers/([^/]+) | rest |
| PATCH | /api/suppliers/([^/]+) | rest |
| POST | /api/suppliers/([^/]+)/scan | rest |
