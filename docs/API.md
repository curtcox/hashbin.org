# HashBin.org API Reference

## Overview

The HashBin.org API is built on Cloudflare Workers and provides RESTful endpoints for content management, authentication, and account operations.
Uploads are served from a dedicated content domain so user-controlled files do not share an origin with auth cookies, the dashboard, or API routes.

**Base URL**: 
- Development: `http://localhost:8787`
- Production: `https://hashbin.org`

**Content URL Base**:
- Production: `https://256t.us/{cid}`
- Upload and metadata responses include a `url` field and metadata responses include `download_domain`.

## Charges and balance refusals

Money fields stay in cents. `cost_cents` is a whole number, rounded **up**; prices are often a
fraction of a cent, so read `cost_microdollars` for the exact price or charge. Every paid response (upload, extend, rate-limit purchase, alias
claim/renew/buy, offers, personal aliases) also carries `cost_microdollars` and, where known,
`balance_microdollars` (1¢ = 10,000 µ$), with the same values in `X-Cost-Microdollars` and
`X-Balance-Microdollars` (exposed through CORS). A balance refusal is `402` (was `400`) with
`error`/`code` `insufficient_balance`, `required_cents`, `required_microdollars` and
`links.deposit`.

## Authentication

Every credential carries **scopes** (what it may do) and may carry **caveats** (how
much). Each API route declares the scope it needs; anything undeclared is refused.

| Credential | How it is sent | What it may do |
|---|---|---|
| Signed-in session (Clerk) | `Authorization: Bearer <clerk-jwt>` | Everything for the account. The `ADMIN_USER_ID` session also holds every admin scope. |
| API key | `Authorization: ApiKey hbk_…` or `X-API-Key: hbk_…` | Only its scopes, within its caveats |
| SDK app access token (OAuth + DPoP) | `Authorization: DPoP <access-token>` and `DPoP: <proof-jwt>` | Approved scopes/limits, constrained to the signing key |
| Unbound app access token (raw OAuth) | `Authorization: Bearer <access-token>` | Approved scopes/limits, without device binding |
| Admin key | `Authorization: ApiKey hba_…` | Only its admin scopes |
| devicebasedauth.org device credential | `Authorization: DBA <credential>` and `DPoP: <proof-jwt>` signed by the device key | The scopes its grants name as `hashbin:<scope>`, within its spend cap; its DBA account must be linked |
| devicebasedauth.org access token | `Authorization: Bearer <token>` (JWS `typ` `dba-access+jwt`, ≤10 minutes) | Same as the credential it came from, without device binding |

Account management is **session-only**: API keys, admin keys, changing or deleting developer
apps, account settings, app authorizations, download budgets and sessions, deposits, provider
linking and account deletion can never be reached with a key or app token. Registering and
listing apps are the exception: `apps:register` and `apps:read` below.

### Scopes

| Scope | Allows |
|---|---|
| `content:write` | `POST /api/content` (spends) |
| `content:extend` | `POST /api/content/{cid}/extend` (spends), and extensions in `POST /api/bulk` |
| `content:delete` | `DELETE /api/content/{cid}` for content you uploaded |
| `uploads:read` | `GET /api/user/uploads` |
| `availability:read` | `GET /api/user/availability` |
| `balance:read` | `GET /api/balance` |
| `account:read` | The cross-site name for `balance:read`: `GET /api/balance`, `GET /api/dba/summary`, the MCP balance tool |
| `transactions:read` | `GET /api/balance/history` |
| `ratelimit:purchase` | `POST /api/content/rate-limit/purchase` (spends) |
| `downloads:spend` | `POST /api/downloads/sign` and funded downloads on 256t.us (spends) |
| `suppliers:read` | `GET /api/suppliers` |
| `suppliers:write` | Create, change, remove and rescan suppliers |
| `apps:read` | `GET /api/developers/apps`: list your apps |
| `apps:register` | `POST /api/developers/apps`, only for redirect URIs on the credential's `app_origins`. Never in a preset; device sessions and devicebasedauth.org grants do not get it |
| `admin:disputes` | Dispute review and resolution, repeat infringers, admin action log |
| `admin:takedown` | `POST /api/admin/content/{cid}/delete`, and deleting any content |
| `admin:stats` | Statistics, admin health, alerts (read, acknowledge, test), audit log |
| `admin:costs` | Costs, profitability, cost-safety brake |
| `admin:backups` | Backup status, files and runs |
| `admin:restore` | `POST /api/admin/restore` |
| `admin:export` | `GET /api/admin/export` |
| `admin:accounts` | `POST /api/admin/accounts/move`: move an account to a new user ID (`{from, to, dry_run}`) |

Admin scopes are held only by admin keys and the `ADMIN_USER_ID` session. A missing
scope answers `403 insufficient_scope`; a session-only route answers `403 session_required`.

### Caveats

Optional limits on a key or app grant. They can be tightened later, never loosened.

| Caveat | Limits |
|---|---|
| `monthly_spend_limit_cents` | Total spent through the credential per month: uploads, extensions, rate-limit purchases and download leases. Required for apps that hold a spending scope. |
| `max_retention_months` | Retention one upload or extension may buy (apps publish at the lower of this and your default) |
| `max_upload_bytes` | Largest upload |
| `content_types` | Media types an upload may declare |
| `cids` | The only content the credential may extend, delete, buy rate limits for, sign or download |
| `expires_at` | (App grants) when the grant stops working; keys use their own `expires_at` |
| `app_origins` | 1 to 20 exact HTTPS origins (`https://you.github.io`) that apps registered through the credential may redirect to. Required with `apps:register` |
| `app_origins_acknowledged` | The `app_origins` the owner accepted as shared (a host such as github.io, or other apps there) when making the credential |

A request outside a caveat answers `403 caveat_violation` naming the caveat; spending past
the monthly limit answers `400 spending_limit_exceeded`.

### API keys

Format: `hbk_<route>.<random>.<tag>`. The signed route names the account and key, so no
lookup table is needed; HashBin stores only the key's SHA-256 hash and shows the key
once. Keys need at least one scope, last 90 days by default and at most a year, and
number at most 25 active per account. Keys from before scopes existed (`hb_…`, `hb2_…`)
are revoked.

### App tokens (OAuth)

For a browser save button, prefer SDK `publish()`: the user approves the exact bytes and
price on HashBin, and the client receives only a verified CID. Use an OAuth allowance for
background saves or other delegated API operations. See [browser client safety](browser-client-safety.md).

OAuth uses authorization code + PKCE (S256), with no client secret. Each approval is a separate
grant. Users can remove requested scopes and tighten `spending_limit` (US dollars/month),
`max_retention_months` and `max_upload_bytes` (1–5242880 for this consent field). Spending scopes
require a monthly cap. SDK defaults are $1/month and 1 MiB per file; consent defaults to a
30-day grant and offers 1, 7, 30, 90 or 365 days, or no grant expiry.

| Endpoint | Contract |
| --- | --- |
| `GET /oauth/authorize` | Consent page; `client_id`, exact registered `redirect_uri`, `response_type=code`, `scope`, `state`, `code_challenge`, `code_challenge_method=S256`; optional limits above and `dpop_jkt` |
| `POST /oauth/authorize` | Account session only; JSON authorization fields plus optional `granted_scopes`, `granted_spending_limit`, `granted_max_retention_months`, `granted_max_upload_bytes`, `expires_in_days`; redirect to the registered URI, or `{redirect_to}` for `Accept: application/json` |
| `POST /oauth/token` | JSON `grant_type=authorization_code`, `client_id`, `code`, `redirect_uri`, `code_verifier`; a DPoP-bound code requires the matching proof |
| `POST /oauth/token` (refresh) | JSON `grant_type=refresh_token`, **`client_id`**, `refresh_token`; bound refresh tokens require a proof from the original key |
| `GET /oauth/dpop-nonce` | `{nonce}`: a server-signed nonce valid for five minutes; no credential needed |
| `POST /oauth/revoke` | JSON `{token, token_type_hint: "refresh_token"}` revokes the token's grant and refresh family, even for an already-rotated refresh token; access-token revocation also identifies the grant; invalid/already-revoked inputs return 200 quietly |

Authorization codes expire after 10 minutes and work once. Access tokens last **15 minutes**.
New refresh tokens expire after **seven idle days**; the original family's absolute lifetime
is **90 days**, regardless of rotation. Grant expiry can end access sooner. A replayed rotated
refresh token revokes the whole grant. Missing/mismatched `client_id`, revoked/expired grants,
and key mismatches cannot mint replacement tokens. Token requests may pass `scope` to request
fewer of the grant's permissions. Token and nonce responses are not cacheable.

New hosted-SDK authorizations include `dpop_jkt` and receive `token_type: "DPoP"`, with `cnf.jkt`
in the signed access token. Raw OAuth without DPoP still receives bearer tokens; existing tokens
are not retroactively bound. Clients outside the SDK must implement DPoP and refresh locking
separately. The bundled native and command-line examples currently use unbound OAuth.

#### DPoP proof requirements

Get a nonce from `/oauth/dpop-nonce`. Send a signed ES256 JWT in `DPoP` on exchange, refresh and
every bound resource request. Its protected header uses `typ: "dpop+jwt"`, `alg: "ES256"` and a
public EC P-256 `jwk` without private material. The authorization request's `dpop_jkt` is the
SHA-256 JWK thumbprint; the same key must sign the exchange and future proofs.

Claims: exact HTTP method `htm`; absolute `htu` containing origin/path without query or fragment;
integer `iat` within 60 seconds; a unique `jti` (16–200 characters); and the server `nonce`.
Resource requests also need `ath`, the Base64URL SHA-256 hash of the access token, and
`Authorization: DPoP <access-token>`. The API and funded-content worker share replay receipts.
A token-endpoint proof or code-binding failure returns `400 invalid_dpop_proof`; an invalid
resource credential returns 401. Obtain a new nonce before the cached one expires.

#### Shared-origin registration and account recovery

Create/update developer apps with `shared_origin_acknowledged: true` when known GitHub/GitLab
shared hosts or another active app use a redirect origin. Otherwise registration returns
`400 shared_origin_acknowledgement_required`, including `warnings` (origins/app names) and a
`guide` URL. CORS derives from active registrations only, and paths cannot isolate co-hosted apps.

`GET /api/account/authorizations` returns `authorizations` with grant limits, current monthly
spend, `last_used_at`, and recent `uploads`, plus bounded `security_events` for first use,
refresh reuse revocation and reaching 80% of the monthly cap. These are in-app notifications.
`DELETE /api/account/authorizations/:grantId` revokes one grant; an app ID revokes its grants.
`DELETE /api/account/authorizations` revokes all OAuth grants and refresh tokens. Separately
managed API keys remain active. These management routes require the account session.

### Admin keys

Format: `hba_<route>.<random>.<tag>`. Issued, listed and revoked only by the
`ADMIN_USER_ID` session (`POST|GET /api/admin/keys`, `DELETE /api/admin/keys/{key_id}`, or
`/admin/keys.html`), each with chosen admin scopes and an expiry of 1–90 days. They stop
working if `ADMIN_USER_ID` changes. There is no shared admin token.

All key and download-token tags use separate keys derived from `DOWNLOAD_TOKEN_SECRET`, so
one kind of credential can never verify as another.

### devicebasedauth.org credentials

[devicebasedauth.org](https://devicebasedauth.org) ("DBA") device-bound credentials work instead
of API keys once you link your DBA account (**Account Settings → devicebasedauth.org**). Send
`Authorization: DBA <credential>` with a fresh `DPoP: <proof>` per request; grants name HashBin
scopes as `hashbin:<scope>`, and `hashbin:session` makes the device a session that cannot mint
credentials or delete the account. Spend caps, downloads, gated grants (`403 gate_pending`),
revocation, CORS and the `/api/auth/dba/*` routes: [devicebasedauth.md](devicebasedauth.md).

## Rate Limits

Rate limits are enforced per authentication context:

| Authentication | Limit |
|----------------|-------|
| Anonymous | 100 requests/minute |
| Signed-in session | 1,000 requests/minute |
| Per API key, app grant, devicebasedauth.org credential or admin key | 500 requests/minute |

The content download host (`256t.us`) separately allows 30 requests per IP per
minute for anonymous or exhausted identities. Confirmed funded content requests bypass this limit; see Funded downloads below. An HTTP 429 means the request was throttled, not that the content is
missing. Bulk download and verification clients should wait for the `Retry-After`
header, then retry the same CID. Error responses are not cacheable; HTTP 404
indicates missing, deleted, or expired content.

When rate limit is exceeded, the API returns:
```http
HTTP/1.1 429 Too Many Requests
Content-Type: application/json

{
  "error": "AUTH_RATE_LIMITED",
  "message": "Rate limit exceeded. Please try again later."
}
```

## Error Codes

### Authentication Error Codes

| Code | Description | HTTP Status |
|------|-------------|-------------|
| `AUTH_MISSING` | No authentication provided | 401 |
| `AUTH_INVALID_FORMAT` | Malformed token or key | 401 |
| `AUTH_EXPIRED` | Token or key has expired | 401 |
| `AUTH_KEY_REVOKED` | API key or devicebasedauth.org credential has been revoked | 401 |
| `AUTH_USER_DELETED` | User account has been deleted | 401 |
| `AUTH_ENV_MISMATCH` | Test key in prod or vice versa | 401 |
| `AUTH_RATE_LIMITED` | Rate limit exceeded | 429 |
| `AUTH_KEY_LIMIT` | Maximum API keys reached (25) | 400 |
| `AUTH_DBA_PROOF_INVALID` | devicebasedauth.org credential without a valid, unused DPoP proof for this request (`dba_code` says why) | 401 |
| `AUTH_DBA_NOT_LINKED` | The credential's devicebasedauth.org account (`dba_account`) is not linked to a HashBin account | 403 |
| `AUTH_DBA_UNAVAILABLE` | devicebasedauth.org's keys, revocation lists or catalog could not be fetched; verification fails closed | 503 |
| `gate_pending` / `dba_denied` / `online_required` | A devicebasedauth.org grant that DBA decides online is waiting for its gates, was refused, or cannot be checked ([details](devicebasedauth.md#grants-that-need-dba-online)) | 403 |
| `insufficient_scope` | The credential lacks the route's scope | 403 |
| `session_required` | The route is for a sign-in only (some also refuse devicebasedauth.org device sessions) | 403 |
| `caveat_violation` | The request is outside one of the credential's caveats | 403 |
| `spending_limit_exceeded` | The key's or app's monthly spending limit would be passed | 400 |
| `agent_not_allowed` | An agent browser (Web Bot Auth headers, or a Cloudflare verified bot) asked for a sensitive action: API keys, app approval, account links, deposits, account settings or deletion, admin changes. The person finishes it on hashbin.org themselves | 403 |

### Error Response Format

```json
{
  "error": "AUTH_MISSING",
  "message": "No authentication provided"
}
```

## Endpoints

### Route index

Every route in `API_ROUTES` (`src/api-routes.js`) with the access it declares: public, the
account's own session, or the scopes a key or app token needs (any one suffices). The
sections after this one describe the main routes in detail.

<!-- BEGIN GENERATED ROUTE INDEX: node scripts/docs/generate-api-route-index.mjs -->

| Method | Path | Access |
|--------|------|--------|
| GET | `/api/account/circle/{[0-9a-f-]{36}}` | `circle:read` |
| GET | `/api/account/circle/{[0-9a-f-]{36}}/review` | `circle:read` |
| POST | `/api/account/circle/{[0-9a-f-]{36}}/check` | `circle:check` |
| GET | `/api/account/circle` | account session |
| POST | `/api/account/circle/prepare` | `account-session` |
| POST | `/api/account/circle/activate` | `circle:manage` |
| POST | `/api/account/circle/check` | account session |
| GET, PUT, DELETE | `/api/dba/domain-proof` | operator publishing key |
| GET | `/.well-known/devicebasedauth.json` | public |
| GET | `/.well-known/dba-audience.json` | public |
| GET | `/.well-known/jwks.json` | public |
| POST | `/api/bulk` | `uploads:read` or `content:extend` or `content:delete` |
| POST | `/mcp` | `balance:read` or `account:read` or `content:write` or `uploads:read` or `aliases:read` or `aliases:write` or `content:delete` or `apps:read` or `apps:register` or `transactions:read` or `availability:read` or `content:extend` or `ratelimit:purchase` or `suppliers:read` |
| GET | `/\.well-known/oauth-protected-resource{/mcp}?` | public |
| GET | `/api/aliases/{id}/disputes` | public |
| GET | `/api/aliases/{id}` | public |
| POST | `/api/aliases/{id}/{claim\|renew\|buy}` | `aliases:purchase` |
| PUT | `/api/aliases/{id}/value` | `aliases:write` |
| PATCH | `/api/aliases/{id}` | `aliases:write` |
| PUT, DELETE | `/api/aliases/{id}/listing` | `aliases:sell` |
| GET | `/api/aliases/{id}/offers` | `aliases:sell` |
| POST | `/api/aliases/{id}/offers` | `aliases:purchase` |
| DELETE | `/api/aliases/{id}/offers/{id}` | `aliases:purchase` |
| POST | `/api/aliases/{id}/offers/{id}/{accept\|decline}` | `aliases:sell` |
| POST | `/api/admin/aliases/{id}/{suspend\|restore\|reclaim\|assign}` | `admin:takedown` |
| GET | `/api/aliases/{id}/resolve` | public |
| GET | `/api/user/aliases` | `aliases:read` |
| POST | `/api/user/aliases/personal` | `aliases:purchase` |
| POST | `/api/user/aliases/personal/{id}/renew` | `aliases:purchase` |
| PUT, PATCH, DELETE | `/api/user/aliases/personal/{id}` | `aliases:write` |
| GET | `/api/user/aliases/personal/{id}` | `aliases:read` |
| POST | `/api/user/aliases/personal/{id}/invites` | `aliases:share` |
| DELETE | `/api/user/aliases/personal/{id}/members/{id}` | `aliases:share` |
| POST | `/api/user/aliases/joined` | `aliases:share` |
| GET, PUT | `/api/downloads/budget` | account session |
| PUT | `/api/{auth/apikeys\|oauth/grants\|auth/dba/credentials}/{id}/download-budget` | `account-session` |
| GET, DELETE | `/api/downloads/sessions` | account session |
| POST | `/api/downloads/session` | `account-session` |
| POST | `/api/downloads/sign` | `downloads:spend` |
| GET, HEAD | `/health` | public |
| GET | `/api/config` | public |
| GET, HEAD | `/v1/prices` | public |
| GET, HEAD | `/v1/books` | public |
| POST | `/api/auth/callback` | public |
| GET | `/api/auth/session` | account session |
| POST | `/api/auth/logout` | account session |
| POST | `/api/auth/link` | `account-session` |
| POST | `/api/auth/apikeys` | `account-session` |
| GET | `/api/auth/apikeys` | account session |
| DELETE | `/api/auth/apikeys/{id}` | account session |
| PATCH | `/api/auth/apikeys/{id}` | `account-session` |
| DELETE | `/api/auth/account` | `account-session` |
| GET | `/api/auth/dba/link` | account session |
| DELETE | `/api/auth/dba/link` | `account-session` |
| POST | `/api/auth/dba/link/start` | `account-session` |
| POST | `/api/auth/dba/link/finish` | `account-session` |
| GET | `/api/auth/dba/credentials` | account session |
| GET | `/auth/dba/callback` | public |
| POST | `/api/auth/dba/signin/start` | public |
| POST | `/api/auth/dba/signin/finish` | public |
| GET | `/api/account/sign-in-methods` | account session |
| PUT | `/api/account/sign-in-methods` | `account-session` |
| POST | `/api/dba/events` | public |
| POST | `/api/developers/apps` | `account-session` or `apps:register` |
| GET | `/api/developers/apps` | account session or `apps:read` |
| GET | `/api/developers/origins/warnings` | account session |
| GET, PUT | `/api/developers/apps/{id}/run` | `account-session` |
| POST | `/api/admin/apps/{id}/run/{suspend\|restore}` | `admin:takedown` |
| GET | `/api/developers/apps/{id}/safety` | account session |
| POST | `/api/developers/apps/{id}/safety` | account session |
| PATCH | `/api/developers/apps/{id}` | `account-session` |
| DELETE | `/api/developers/apps/{id}` | account session |
| GET | `/api/publish/app` | public |
| POST | `/api/publish` | account session |
| POST | `/oauth/authorize` | `account-session` |
| GET | `/oauth/authorize` | public |
| GET | `/oauth/dpop-nonce` | public |
| POST | `/oauth/token` | public |
| POST | `/oauth/revoke` | public |
| GET | `/api/account/settings` | account session |
| GET | `/api/account/export` | account session |
| PATCH | `/api/account/settings` | account session |
| DELETE | `/api/account/authorizations` | account session |
| GET | `/api/account/authorizations` | account session |
| DELETE | `/api/account/authorizations/{id}` | account session |
| PATCH | `/api/account/authorizations/{id}` | `account-session` |
| GET | `/api/dba/summary` | `balance:read` or `account:read` |
| GET | `/api/balance` | `balance:read` or `account:read` |
| GET | `/api/balance/history` | `transactions:read` |
| POST | `/api/balance/deposit` | account session |
| POST | `/api/balance/dev-deposit` | account session |
| POST | `/api/payments/calculate` | public |
| POST | `/api/content` | `content:write` |
| POST | `/api/content/{id}/operations/{id}` | `content:write` |
| GET | `/api/content/{id}/operations/{id}` | `uploads:read` |
| POST | `/api/content/{id}/upload` | `content:write` |
| POST | `/api/uploads` | `content:write` |
| POST | `/api/uploads/{id}/{parts/[0-9]+\|complete\|abort}` | `content:write` |
| POST | `/api/content/rate-limit/purchase` | `ratelimit:purchase` |
| GET | `/api/content/{id}/exists` | public |
| GET | `/api/content/{id}/rate-limit` | public |
| GET | `/api/content/{id}/availability` | public |
| GET | `/api/content/{id}/disputes` | public |
| POST | `/api/content/{id}/disputes/appeal` | account session |
| GET | `/api/content/{id}/disputes/{disp_[A-Za-z0-9-]+}/messages` | account session |
| POST | `/api/content/{id}/disputes/{disp_[A-Za-z0-9-]+}/messages` | account session |
| GET | `/api/content/{id}/suppliers` | public |
| GET | `/api/content/{id}` | public |
| POST | `/api/content/{id}/extend` | `content:extend` |
| DELETE | `/api/content/{id}` | `content:delete` or `admin:takedown` |
| POST | `/api/donate/cid/{id}` | public |
| GET | `/api/user/uploads` | `uploads:read` |
| GET | `/api/user/availability` | `availability:read` |
| GET | `/api/steps` | account session |
| PUT | `/api/steps` | `account-session` |
| POST | `/api/steps/finish` | `account-session` |
| DELETE | `/api/steps` | account session |
| POST | `/api/content/{id}/steps` | `content:write` |
| GET | `/api/content/{id}/notes` | public |
| GET | `/api/imports` | account session |
| PUT | `/api/imports/{github\|microsoft\|google}` | `account-session` |
| POST | `/api/imports/{github\|microsoft\|google}/finish` | `account-session` |
| DELETE | `/api/imports/{github\|microsoft\|google}` | account session |
| POST | `/api/imports/{github\|microsoft\|google}/run` | `content:write` |
| POST | `/api/imports/{github\|microsoft\|google}/publish-back` | `content:write` |
| GET | `/api/living` | account session |
| POST | `/api/living` | `account-session` |
| DELETE | `/api/living/{id}` | account session |
| POST | `/api/living/{id}/run` | `content:write` |
| GET | `/api/imports/syncs` | account session |
| POST | `/api/imports/{github\|microsoft\|google}/syncs` | `account-session` |
| DELETE | `/api/imports/syncs/{id}` | account session |
| POST | `/api/imports/sync/{id}` | public |
| POST | `/api/dba/leaked-keys` | public |
| POST | `/api/content/{id}/provenance` | `content:write` |
| GET | `/api/content/{id}/provenance` | public |
| DELETE | `/api/content/{id}/provenance/{prv_[0-9A-Z]{16}}` | `content:write` |
| POST | `/api/disputes` | public |
| GET | `/api/disputes` | public |
| POST | `/api/disputes/appeal` | public |
| POST | `/api/disputes/messages` | public |
| GET | `/api/account/dispute-messages` | account session |
| GET | `/api/disputes/{id}` | public |
| POST | `/api/suppliers` | `suppliers:write` |
| GET | `/api/suppliers` | `suppliers:read` |
| GET | `/api/suppliers/{id}` | public |
| DELETE | `/api/suppliers/{id}` | `suppliers:write` |
| PATCH | `/api/suppliers/{id}` | `suppliers:write` |
| POST | `/api/suppliers/{id}/scan` | `suppliers:write` |
| POST | `/api/admin/keys` | admin session |
| GET | `/api/admin/keys` | admin session |
| DELETE | `/api/admin/keys/{id}` | admin session |
| GET | `/api/admin/disputes` | `admin:disputes` |
| PATCH | `/api/admin/disputes/{id}` | `admin:disputes` |
| GET | `/api/admin/disputes/{id}/messages` | `admin:disputes` |
| POST | `/api/admin/content/{id}/delete` | `admin:takedown` |
| GET | `/api/admin/repeat-infringers` | `admin:disputes` |
| GET | `/api/admin/actions` | `admin:disputes` |
| GET | `/api/admin/stats` | `admin:stats` |
| GET | `/api/admin/stats/financial` | `admin:stats` |
| GET | `/api/admin/stats/content` | `admin:stats` |
| GET | `/api/admin/health` | `admin:stats` |
| POST | `/api/admin/alerts/test` | `admin:stats` |
| GET | `/api/admin/alerts` | `admin:stats` |
| POST | `/api/admin/alerts/{id}/acknowledge` | `admin:stats` |
| GET | `/api/admin/audit-log` | `admin:stats` |
| GET | `/api/admin/export` | `admin:export` |
| GET, POST | `/api/admin/cost-safety` | `admin:costs` |
| POST | `/api/admin/cost-safety/run/refresh` | `admin:costs` |
| GET | `/api/admin/cost-safety/history` | `admin:costs` |
| GET | `/api/admin/costs` | `admin:costs` |
| GET | `/api/admin/costs/by-service` | `admin:costs` |
| POST | `/api/admin/costs/record` | `admin:costs` |
| GET | `/api/admin/profitability` | `admin:costs` |
| GET | `/api/admin/backups` | `admin:backups` |
| POST | `/api/admin/backups/run` | `admin:backups` |
| GET | `/api/admin/backups/file` | `admin:backups` |
| GET | `/api/admin/backups/{id}/files` | `admin:backups` |
| POST | `/api/admin/restore` | `admin:restore` |
| POST | `/api/admin/accounts/move` | `admin:accounts` |
| GET | `/api/public/deletions/stats` | public |
| GET | `/api/public/deletions/{id}` | public |
| GET | `/api/public/deletions` | public |

<!-- END GENERATED ROUTE INDEX -->

### Aliases

Global names cost 100 cents per year (1–10 prepaid years, maximum outstanding term
10 years). Personal aliases cost 1 cent per month (1–120 prepaid months, default 12).
Prices and fee quotes are returned by the API. All amounts are integer cents.

- `GET /api/aliases/{name}` returns status, CID, paid-through time, yearly price,
  listing price and the last 100 public value/ownership changes. Owner account IDs
  are never public; `is_owner` is meaningful only for the caller's own session.
- `GET /api/aliases/{name}/resolve` returns `{ cid, source: 'personal' | 'global' }`.
  Optional session or `aliases:read` auth selects an active personal override first.
  Resolution follows the cost brake/hard stop, and changes may take 60 seconds.
- `POST /api/aliases/{name}/claim`: `{ cid, years, request_id }`.
  `POST .../renew`: `{ years, request_id }`. Both require `aliases:purchase`.
- `PUT .../value`: `{ cid }`; `PATCH /api/aliases/{name}`: `{ auto_renew }`.
  Require `aliases:write`. Enabling auto-renew through a key/grant additionally
  requires `aliases:purchase` and binds renewals to that credential's limits.
- `PUT .../listing`: `{ price_cents }`; `DELETE .../listing`: remove it.
  `aliases:sell`; minimum sale price 100 cents.
- `POST .../buy`: `{ price_cents, request_id }`; `aliases:purchase`.
  A changed listing returns `price_changed` (409). The seller receives price less
  10%, rounded up, with a minimum fee of 10 cents; remaining term/CID transfer.
- `GET .../offers` requires `aliases:sell`. `POST .../offers` requires
  `aliases:purchase`: `{ amount_cents, expires_in_days, request_id }` (7 days by
  default, at most 30). The amount is held immediately. `DELETE .../offers/{id}`
  withdraws it. `POST .../offers/{id}/accept` or `/decline` requires `aliases:sell`.
  Holds return on every unsuccessful ending. Acceptance consumes the existing
  hold; its purchase transaction has zero additional debit and records the price.
- `GET /api/user/aliases` (`aliases:read`) returns `personal`, `global`, `offers`,
  `changes_left` and personal price/term/cap quotes. CID caveats narrow the result.
- `POST /api/user/aliases/personal`: `{ name, cid, months, request_id }`;
  `POST .../personal/{name}/renew`: `{ months, request_id }`. `aliases:purchase`.
  `PUT .../personal/{name}` changes `{ cid, expected_cid? }` ([sharing and safe saves](shared-aliases.md)), `PATCH` changes `{ auto_renew }`,
  and `DELETE` removes without refund (`aliases:write`).
- `POST /api/admin/aliases/{name}/suspend|restore|reclaim|assign` requires
  `admin:takedown`. Assignment takes `{ owner_id, cid }` and can assign reserved names.
- `GET /api/aliases/{name}/disputes` returns public report history without reporter
  contact details.
- `POST /api/disputes` accepts `{ target_type: 'alias', name, claim_type, evidence,
  contact }` with `trademark`, `impersonation`, `abuse` or `other` as claim type.
  Admin review can suspend or reclaim; reports do not automatically block content.

Names are lowercase ASCII, 1–63 unreserved characters, beginning/ending in a letter
or digit, without consecutive dots or CID lookalikes. Values must be complete CIDs,
including inline CIDs or content hosted by other suppliers. Expired names stop
resolving (410); owners have 30 days to renew. Suspended names return 451. Personal
aliases disappear after the same 30-day grace. Reserved names require admin assignment. Admin assignment is limited to reserved names. Upheld trademark reports only suspend names; requesting reclamation through that report returns `trademark_suspension_only` (400).
Every account has 100 personal changes/global repoints per UTC day (429 `change_limit`
with `Retry-After`), plus a separate 100-purchase limit. Personal/global settings and global listings count as
changes too. Keys and grants share their existing monthly spending limits.

Supply a unique `request_id` on paid operations, reusing it only for exact retries.
Completed receipts remain for 31 days. Unknown debit outcomes are reconciled before
another operation; an undebited interrupted request is cancelled rather than charged
later (`operation_cancelled`, 409: submit a fresh request ID). Outboxes retry credits,
refunds, revenue, indexes and transactions. At most 1,000 unfinished money receipts
per account may be in flight; completed acknowledgements release that capacity.

`https://256t.us/@{name}` issues a 302 to the CID, or `/a/{cid}` for strict
`/a/@{name}` requests. Identified responses are `private, no-store`; anonymous
redirect TTLs never extend the shared record's 60-second freshness window. Signed
URLs are CID-specific and cannot target aliases. Alias redirects do not forward query
parameters (for example `?download=true`); apply download options to the resolved CID URL.
The content request still needs any required download authorization; resolving a name
with `aliases:read` does not grant `downloads:spend` or prepaid download capacity.

Aliases name a single file, with no directory routing or separate origin per name.
The final content response retains `Content-Security-Policy: default-src 'none'; sandbox`,
`X-Content-Type-Options: nosniff` and `X-Frame-Options: DENY`. Plain HTML text and links
can display with the correct MIME type; scripts, styling, images, form submission and
normal origin storage are unavailable. Host an interactive app shell on your own HTTPS
origin and use aliases for source artifacts or data snapshots. Personal mappings are
private, but bytes remain retrievable by CID; encrypt sensitive data before upload.
Names can be repointed, sold and reclaimed after expiry, so pin reviewed CIDs for code
you execute. An absent or expired personal record falls back to the global name; check
`source` when a personal result is required.

See the public guide for [personal home-page publishing](../frontend/docs/aliases.html#home-page),
[a todo app and named backups](../frontend/docs/aliases.html#todo-app), and
[page/app security implications](../frontend/docs/aliases.html#security).

### Health

`GET /health` (public) reports each component's status and the deployed commit, with HTTP 503
when a component is down. `/` is the static website, not an API. See [health.md](health.md).

---

### Authentication Endpoints

These endpoints manage user sessions and API keys. App OAuth endpoints and recovery controls are described above.

---

#### GET /api/auth/session

Get information about the current authenticated session.

**Authentication:** Required (Clerk session or API key)

**Response:**
```json
{
  "user_id": "user_abc123",
  "auth_method": "clerk",
  "session_id": "sess_xyz789",
  "profile": {
    "user_id": "user_abc123",
    "providers": [
      {
        "provider": "google",
        "provider_user_id": "google_id_123",
        "linked_at": "2026-01-14T00:00:00.000Z"
      }
    ],
    "created_at": "2026-01-14T00:00:00.000Z",
    "updated_at": "2026-01-14T00:00:00.000Z"
  }
}
```

**Error Responses:**
- `401 AUTH_MISSING` - No authentication provided
- `401 AUTH_INVALID_FORMAT` - Invalid token/key format
- `401 AUTH_EXPIRED` - Token/key has expired

---

#### POST /api/auth/logout

Invalidate the current Clerk session.

**Authentication:** Required (Clerk session only, not API key)

**Response:**
```json
{
  "success": true,
  "message": "Session invalidated successfully"
}
```

**Error Responses:**
- `401 AUTH_MISSING` - No authentication provided
- `403` - API keys cannot be used for logout

---

#### POST /api/auth/callback

OAuth callback handler for custom flows.

**Note:** In standard Clerk integration, OAuth callbacks are handled by Clerk's frontend SDK. This endpoint is provided for completeness but returns 501 Not Implemented.

**Response:**
```json
{
  "error": "Not implemented",
  "message": "OAuth callbacks are typically handled by Clerk frontend SDK."
}
```

---

#### POST /api/auth/link

Link additional OAuth provider to existing account.

**Authentication:** Required (Clerk session only)

**Note:** OAuth provider linking is handled by Clerk's frontend SDK. This endpoint is provided for documentation but returns 501 Not Implemented.

**Response:**
```json
{
  "error": "Not implemented",
  "message": "OAuth provider linking is handled by Clerk frontend SDK. Use Clerk Components."
}
```

After linking a provider via Clerk's frontend, the `user.updated` webhook will automatically update the backend profile.

---

### API Key Management

These endpoints manage API keys. They are session-only.

---

#### POST /api/auth/apikeys

Create a new API key.

**Request Body:**
```json
{
  "name": "Publisher",
  "scopes": ["content:write"],
  "caveats": { "max_upload_bytes": 1048576, "max_retention_months": 12, "monthly_spend_limit_cents": 200 },
  "expires_at": "2027-01-27T00:00:00.000Z"
}
```

**Parameters:**
- `scopes` (required): at least one user scope
- `caveats` (optional): see Caveats
- `name` (optional): defaults to "Key", then "Key 2", "Key 3"…
- `expires_at` (optional): at most a year ahead; defaults to 90 days
- `download_budget` (optional): `{daily_cap_cents, monthly_cap_cents}` for `downloads:spend`

**Response (201):** the key's metadata (`key_id`, `name`, `scopes`, `caveats`, `created_at`,
`expires_at`) and `api_key`, which is shown only here.

**Error Responses:** `400` for invalid scopes, caveats, name or expiration, or `AUTH_KEY_LIMIT`.

---

#### GET /api/auth/apikeys

List the account's keys with `scopes`, `caveats`, `last_used_at`, `usage_count` and `revoked`.
Key values and hashes are never returned.

---

#### PATCH /api/auth/apikeys/{key_id}

Rename a key or narrow it: `{ "name"?, "scopes"?, "caveats"? }`. Scopes may only be removed
(`400 SCOPE_WIDENING` otherwise) and caveats only tightened (`400 CAVEAT_WIDENING`). A Clerk
session must be under 5 minutes old (`403 FRESH_AUTH_REQUIRED`).

---

#### DELETE /api/auth/apikeys/{key_id}

Revoke an API key. Revoking an already revoked key succeeds.

---

#### DELETE /api/auth/account

Delete user account (soft delete).

**Authentication:** Required (Clerk session with 2FA confirmation)

**⚠️ Important:** This action:
- Marks the account as deleted (soft delete)
- Revokes all API keys
- Deletes all user data except payment records
- Cannot be undone

**Response:**
```json
{
  "success": true,
  "message": "Account deleted successfully",
  "retained_data": ["payment_records"]
}
```

**Error Responses:**
- `401` - No authentication provided
- `403` - 2FA confirmation required

---

## Balance Management

These endpoints manage user account balance for content storage payments.

---

#### GET /api/balance

Get the current user's account balance.

**Authentication:** Required (Clerk session or API key)

**Response:**
```json
{
  "balance_cents": 0,
  "total_deposited_cents": 0,
  "total_spent_cents": 0
}
```

**Fields:**
- `balance_cents`: Current account balance in cents (1 dollar = 100 cents)
- `total_deposited_cents`: Lifetime total of all deposits
- `total_spent_cents`: Lifetime total of all spending

**Notes:**
- New users automatically receive a balance of $0.00 (0 cents) upon first login
- Balance is displayed as cents in the API but formatted as dollars in the UI ($0.00)
- All users can view their balance immediately after account creation

**Error Responses:**
- `401 AUTH_MISSING` - No authentication provided
- `404` - User profile not found

**Example:**
```bash
curl -X GET https://hashbin.org/api/balance \
  -H "Authorization: Bearer <clerk-jwt-token>"
```

---

#### GET /api/balance/history

Get transaction history for the current user's balance.

**Authentication:** Required (Clerk session or API key)

**Query Parameters:**
- `limit` (optional): Number of transactions to return (default: 20, max: 100)
- `offset` (optional): Pagination offset (default: 0)
- `type` (optional): Filter by transaction type (`deposit`, `debit`, `refund`)

**Response:**
```json
{
  "transactions": [
    {
      "id": "txn_abc123",
      "type": "deposit",
      "amount_cents": 1000,
      "balance_after_cents": 1000,
      "created_at": "2026-01-14T00:00:00.000Z",
      "description": "Stripe payment"
    },
    {
      "id": "txn_xyz789",
      "type": "debit",
      "amount_cents": 50,
      "balance_after_cents": 950,
      "created_at": "2026-01-14T01:00:00.000Z",
      "description": "Content storage for hash abc..."
    }
  ],
  "pagination": {
    "limit": 20,
    "offset": 0,
    "total": 2
  }
}
```

**Error Responses:**
- `401 AUTH_MISSING` - No authentication provided
- `400` - Invalid query parameters

---

## Hosted publishing endpoints

Third-party clients should invoke these through SDK `publish()`; they do not receive a
HashBin credential. The hosted page is `/publish?client_id=…&redirect_uri=…&state=…&mode=popup|redirect`.
Popup data/results use correlated `postMessage` with exact source/origin checks. Redirect
handoffs use fragments. Hosted saves accept **1 byte to 5 MiB**; SDK fragment handoffs are
limited to **512 KiB**, independently of the raw upload API's 90 MB ceiling.

| Endpoint | Access | Result |
| --- | --- | --- |
| `GET /api/publish/app?client_id=…&redirect_uri=…` | Public | Validates the active app/exact redirect, returns name and shared-origin warnings |
| `POST /api/publish?client_id=…&redirect_uri=…&retention_months=…` | Account session | Raw bytes with their `Content-Type`; returns `cid`, `size_bytes`, `retention_months`, `cost_cents`, `balance_cents`, and a signed `approval` valid for five minutes |
| `POST /api/publish` with `X-HashBin-Approval: <approval>` | Same account session | Identical raw bytes and type; consumes the bound approval once, rechecks app/price and uploads; returns the normal upload result |

The review page renders content as text and denies framing. Clients never receive its approval
ticket. A mismatch returns `400 approval_mismatch`, an expired/invalid ticket returns
`400 approval_expired`, reuse returns `409 approval_used`, and a changed price returns
`409 price_changed`. Multipart form uploads are not accepted on this endpoint: its approval
must bind the exact bytes that are stored. Use a new review after any failed approval.

## Content Endpoints

Uploads go to `hashbin.org`; content is served from the separate origin `https://256t.us/{cid}`.
The frontend's [API reference](https://hashbin.org/docs/api.html) has full request/response details.

### POST /api/content
Upload content (requires authentication; cost is deducted from balance). Body is either raw bytes
(`Content-Type` is stored) or `multipart/form-data` with a `content` file field. Retention is
`retention_months` (query or form field, default 1). Maximum upload size is **90 MB**; larger
requests return `413 Payload Too Large` with `max_upload_bytes` in the body. The current limit is
also published as `max_upload_bytes` in `GET /api/config`. OAuth uploads use the account's
retention default, narrowed by the grant's retention cap, rather than caller retention fields.

Optional query parameter `max_cost_cents` sets a per-upload ceiling, including when duplicate
content extends retention. It must be a non-negative safe integer written in decimal digits;
empty, negative, fractional and unsafe values return `400 invalid_max_cost`. If the computed
charge exceeds it, the server returns `409 max_cost_exceeded` with `cost_cents` and
`max_cost_cents` before debit or storage. This does not replace the credential's monthly cap.
SDK `save(content, {maxCostCents})` sends this parameter.

### Uploads in parts: POST /api/uploads
Files from 65 bytes to 5 GiB (`max_multipart_upload_bytes`) go up in parts; `content:write`.
Hash the file first. `POST /api/uploads` `{cid, retention_months, content_type, max_cost_cents}`
checks the price and balance and returns `201 {upload_id, part_size, part_count, cost_cents,
expires_at}`. Send each part as raw bytes to `POST /api/uploads/{cid}/parts/{n}?upload_id=…`
(every part is `part_size`, 50 MiB, except the last) and keep its `etag`. Then
`POST /api/uploads/{cid}/complete` `{upload_id, parts: [{part_number, etag}]}` checks the stored
bytes against the CID, charges, and answers like `POST /api/content`. A mismatch is deleted
uncharged (`400 cid_mismatch`); `402 insufficient_balance` keeps the checked file until
`expires_at` (24 hours) so you can deposit and complete again. `POST /api/uploads/{cid}/abort`
`{upload_id}` drops it. Refusals: `409 content_exists` (extend it instead), `409
upload_in_progress`, `429 too_many_uploads` (3 open per account).

### GET /api/content/{cid}
Content metadata (public). Includes `url` and `download_domain`.

### POST /api/content/{cid}/extend
Extend retention (requires authentication; cost deducted from balance).

### POST /api/bulk
Up to 100 extend, info and delete operations in one request, each run through its own route
with that route's scope, caveats and price: [bulk operations](bulk-operations.md).

### POST /api/content/{cid}/disputes/appeal, POST /api/disputes/appeal
Appeal an automatic dispute decision (uploader signed in; reporter with the filing's
`appeal_token`): [dispute decisions](dispute-decisions.md).

### Dispute messages
The uploader (signed in, priced per message) and the reporter (with the `appeal_token`, free)
write to each other on a dispute: [dispute messages](dispute-decisions.md#messages).

### GET /api/content/{cid}/availability
How many requests for the file 256t.us served and how many it refused with 429, and why (public,
cached 60 seconds). `windows` holds `24h`, `7d`, `30d` and `lifetime`, each with `served`,
`limited`, `limited_fraction` (`null` with no traffic), `limited_by` (`allowance`, `brake`,
`requester`, `budget`), `served_by` and `unavailable` (404, 451 and 503 answers, not in the
fraction). `allowance` gives the remaining included and purchased requests and
`projected_exhaustion_at` at last week's rate. Counts are reported in batches, so they are lower
bounds (`lower_bound: true`); the zone firewall's 429s never reach the Worker and are not counted
(`waf_counted: false`). Inline CIDs return `404 not_tracked`. A signed-in caller who paid to
store or serve the file (uploaded, extended, bought bandwidth, or had a funded download) also gets
`cost_to_cover` (last week's `allowance` and `brake` refusals priced as a bandwidth purchase) and,
with `?series=hourly|daily`, the buckets; those answers are `private, no-store`.

### GET /api/user/availability
Scope `availability:read`. The 7-day window, allowance and `cost_to_cover` for each file the
caller paid to store or serve. Query: `sort` (`last_paid_at`, `limited_fraction`, `limited`,
`served`, `projected_exhaustion_at`), `order`, `role` (`upload`, `extension`, `bandwidth`,
`funded`), `limited_only=true` (more than 10% refused by `allowance` or `brake`), `limit` (≤ 50)
and `offset`. Sorting and filtering consider the 100 most recently paid files (`considered`).
Funded downloads add at most 100 new files a month.

### GET https://256t.us/{cid}[.{ext}]
Download content (public, no cookies). Returns 451 for disputed content and 404 for deleted or expired content.
An expired (not deleted or disputed) file that verified suppliers still hold answers `302` to one of them,
chosen at random, with `X-HashBin-Source: redirect`; check the bytes against the CID.
Every 429 and 503 carries `Link: <https://hashbin.org/info.html?cid={cid}#availability>; rel="help"`
and a body line with the same address; a 429 also says why in `X-HashBin-Limit-Reason`
(`allowance`, `brake`, `requester` or `budget`). Both headers are readable from browser apps.

---

## Developer App Endpoints

Registering, listing, changing and deleting OAuth apps, and registering with an API key or app grant
(`apps:register`): [developer-apps-api.md](developer-apps-api.md).

App authorizations (session-only):

- `GET /api/account/authorizations`: each grant with its app, `scopes`, `caveats` and `created_at`
- `PATCH /api/account/authorizations/{grant_id}`: `{ "scopes"?, "caveats"? }`, narrowing only
- `DELETE /api/account/authorizations/{grant_id}`: revoke one grant (an app ID revokes all of that app's grants)

---

## Examples

### Example: Creating an API Key

```bash
# With a Clerk session token from the signed-in web app:
curl -X POST https://hashbin.org/api/auth/apikeys \
  -H "Authorization: Bearer <clerk-jwt-token>" \
  -H "Content-Type: application/json" \
  -d '{"name": "Publisher", "scopes": ["content:write"], "caveats": {"monthly_spend_limit_cents": 200}}'
```

### Example: Using an API Key

```bash
# Publish within the key's scope
curl -X POST "https://hashbin.org/api/content?retention_months=12" \
  -H "X-API-Key: hbk_..." -H "Content-Type: text/plain" --data-binary @notes.txt

# Anything else is refused (403 insufficient_scope or session_required)
curl https://hashbin.org/api/balance -H "Authorization: ApiKey hbk_..."
```

### Example: Checking Health

```bash
curl -X GET https://hashbin.org/health
```

---

## Cost safety and prepaid downloads

Paid content includes a finite lifetime request allowance tied to its payments
and reserved storage costs. Every 256t.us GET/HEAD, including a cache hit,
consumes a reservation. Exhaustion returns 429 with Retry-After: 60. Counter
unavailability returns 503. Successful responses expose X-Cache: HIT/MISS and
are cached for at most one hour, bounded by expiry. Additional bandwidth
purchases prepay finite requests at $3 per million, whatever the file size.

Uploads accept 1–120 whole retention months. Extensions and donations cannot
push outstanding retention beyond 10 years from today. Inline uploads are
limited to 60 per account per UTC hour. Accounts under 30 days old may deposit
at most $20 per checkout. Money is
added at tally, which puts the card cost and any top-up fee on top; its `GET /v1/prices` gives both,
and the minimum credit.

The admin endpoints (`admin:costs`: GET/POST /api/admin/cost-safety and its paginated
`/history`, including completed-month reports, usage units and unknown-revenue handling) are
described in [cost safety](cost-safety.md).

`npm run cost-safety:report` exports paginated history using
`COST_SAFETY_ADMIN_KEY` (an `admin:costs` admin key) and reconciles completed periods with normalized
invoice amounts. See the [export runbook](cost-safety.md#export-and-invoice-reconciliation).

The admin page is /admin/costs.html. See [operator setup and policy](cost-safety.md)
for analytics secrets, notification settings, thresholds, and remaining limits.

## Funded downloads on 256t.us

Requesters can pay for downloads after a file's allowance runs out, within caps they set.
Endpoints, credentials and headers: [funded-downloads-api.md](funded-downloads-api.md).

## Support

- **Documentation**: [GitHub Repository](https://github.com/curtcox/hashbin.org)
- **Issues**: [GitHub Issues](https://github.com/curtcox/hashbin.org/issues)

For proof publishing, see [Automated DBA domain ownership proof](dba-domain-proof.md).
