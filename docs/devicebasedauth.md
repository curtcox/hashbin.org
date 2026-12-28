# devicebasedauth.org credentials

[devicebasedauth.org](https://devicebasedauth.org) ("DBA") issues device-bound credentials:
the private key is generated on the device and never leaves it, and the credential lists what
that device may do, for which site, when and where. HashBin accepts them instead of API keys,
and as a device session. Design and open items: [`todo/dba_integration.md`](../todo/dba_integration.md)
(tasks S24, S25).

## Using one

1. Link your DBA account once, signed in to HashBin: **Account Settings → devicebasedauth.org
   → Link** (or `POST /api/auth/dba/link/start`, below). One DBA account links to at most one
   HashBin account; credentials from unlinked DBA accounts get `403 AUTH_DBA_NOT_LINKED`.
2. Create a credential for audience `hashbin.org` at DBA, granting the HashBin scopes it needs
   as actions named `hashbin:<scope>`, e.g. `dba enroll --aud hashbin.org --action hashbin:content:write`.
3. Send it with a fresh DPoP proof per request: `Authorization: DBA <credential>` and
   `DPoP: <proof>` (the DBA SDK and CLI do this). A credential with periodic confirmation also
   sends `DBA-Confirmation: <confirmation>`.

Short-lived DBA access tokens (`dba token --aud hashbin.org`) are accepted as
`Authorization: Bearer <token>` (JWS `typ` `dba-access+jwt`), with the same grants and no
device binding.

## Set up an account from the terminal

Run the helper from this checkout. Open its printed approval URL in a browser on the same
computer and approve at devicebasedauth.org. HashBin returns the callback to the waiting
loopback listener, and the terminal completes sign-in. Capture the revocable session token
instead of displaying it:

```sh
session="$(node scripts/dba-terminal.mjs)"
```

This opens the HashBin account already linked to your DBA identity or creates a DBA-only account.
To link an existing HashBin account, provide that account's existing session credential:

```sh
HASHBIN_SESSION_TOKEN="$session" node scripts/dba-terminal.mjs --link
```

Terminal clients can pass `terminal_port` in the JSON sent to the existing sign-in or link start
route. Verify that the callback state matches the returned `terminal_state`, then send the code
and state to the corresponding finish route. Include the sign-in ticket for sign-in or the same
account authorization for linking. The port must be bound on IPv4 loopback and the callback
window is 10 minutes.

## AI clients on `/mcp` (connector tokens)

An MCP client (Claude, ChatGPT, Claude Code, …) connects to `https://hashbin.org/mcp` with DBA
as its authorization server. `/mcp` answers an unauthenticated call with `401` and
`WWW-Authenticate: Bearer resource_metadata="https://hashbin.org/.well-known/oauth-protected-resource/mcp", scope="balance:read"`;
that metadata (RFC 9728) lists `https://devicebasedauth.org` first in `authorization_servers`
(then HashBin's own OAuth server), and `scopes_supported` lists the `hashbin:<scope>` actions DBA
grants. The owner approves the client at DBA, which gives it a **connector token**: a
one-hour `Authorization: Bearer` JWT (`typ` `at+jwt`, `svc: "connector"`, DBA
spec/credential.md §6d) for audience `hashbin.org` with only HashBin's grant.

- It is accepted on `/mcp` only; anywhere else it is `401 AUTH_INVALID_FORMAT`
  (`dba_code: connector_tokens_not_accepted`).
- The DBA account must be linked (`403 AUTH_DBA_NOT_LINKED` otherwise). It acts as the linked
  user with the scopes its grant allows offline, under the grant's spend cap.
- It is never a session, never decided online, and has no device key; revoking the connection
  at DBA (status list or webhook) ends it like any credential.

`/mcp` takes any credential holding one of its tools' scopes. Each tool runs the ordinary API route
as that caller, so it needs the route's own scope and keeps its caveats, spend cap and price
(paid tools answer `X-Cost-Microdollars` like the route). The catalog is
[`/mcp/tools.json`](../frontend/mcp/tools.json):

| Tool | Scope | Route | Hints |
|------|-------|-------|-------|
| `balance` | `balance:read` (or `account:read`) | `GET /api/balance` | read-only |
| `publish` | `content:write` | `POST /api/content` (text up to 256 KiB: plain, Markdown, HTML, CSV, JSON) | paid, not idempotent, dry run |
| `list_uploads` | `uploads:read` | `GET /api/user/uploads` | read-only |
| `get_content` | any tool scope | `GET /api/content/:cid` | read-only |
| `list_aliases` | `aliases:read` | `GET /api/user/aliases` | read-only |
| `set_alias` | `aliases:write` | `PUT /api/user/aliases/personal/:name` | destructive (replaces the target) |
| `delete_content` | `content:delete` | `DELETE /api/content/:cid` | destructive |
| `list_apps` | `apps:read` | `GET /api/developers/apps` | read-only |
| `register_app` | `apps:register` | `POST /api/developers/apps`, redirect URIs on the origins the grant names | idempotent (same details answer the same app) |
| `balance_history` | `transactions:read` | `GET /api/balance/history` | read-only |
| `list_availability` | `availability:read` | `GET /api/user/availability` | read-only |
| `extend_content` | `content:extend` | `POST /api/content/:cid/extend` (`max_cost_cents` caps the price) | paid, not idempotent, dry run |
| `buy_download_allowance` | `ratelimit:purchase` | `POST /api/content/rate-limit/purchase` | paid, not idempotent, dry run |
| `get_alias` | `aliases:read` | `GET /api/user/aliases/personal/:name` | read-only |
| `set_global_alias` | `aliases:write` | `PUT /api/aliases/:name/value` | destructive (replaces the target) |
| `list_suppliers` | `suppliers:read` | `GET /api/suppliers` | read-only |
| `docs_search` | any tool scope | none: reads the published `/docs/search-index*.json` (`src/services/docs-mcp.js`) | read-only, free |

A **dry run** (a `tools/call` with `_meta` `org.devicebasedauth/dry_run: true`) quotes a paid tool's price in
`price_microdollars`, with the balance when the caller holds `balance:read`, and spends nothing.
Buying or renewing an alias stays outside MCP. `register_app` needs a grant that names the websites
its apps may use (next section); DBA asks the owner for them when the owner allows it.

## What a credential may do

- **Scopes.** Each `hashbin:<scope>` action its grants allow right now (time windows, places,
  expiry, confirmation) is a scope it holds. Every user scope can be granted, including
  `downloads:spend`. Of these only `apps:register` needs more than the action:
- **Registering apps** (`src/auth/dba-app-origins.js`). A grant of `hashbin:apps:register` names the exact
  HTTPS origins as its `resources`: `{"actions":["hashbin:apps:register"],"resources":["https://you.github.io",
  "shared:https://you.github.io"]}`. They act as an API key's `app_origins`, and a `shared:` entry as
  `app_origins_acknowledged`: the owner accepted that other pages on that origin can read those apps' storage.
  A grant with no exact origin (none, `*`, a prefix), one of `hashbin:*`, or one that needs an online
  check gives nothing.
- **Device session.** `hashbin:session` makes the credential a session: it holds every user
  scope but `apps:register` (unless another of its grants gives that) and reaches session routes, but not routes that mint credentials outliving the device
  or end the account (create or change API keys, register or change developer apps, approve
  apps at `/oauth/authorize`, widen app grants, raise key or grant download budgets, open
  browser download sessions, link sign-in providers, link or unlink DBA, delete the account,
  admin keys). Those answer `403 session_required`. It still spends as the credential, under its
  cap, so revoking the device ends everything it could do.
- **Account routes by step-up.** `hashbin:account` reaches those routes, one request at a time,
  only online. The setup file offers it with a gates policy, so DBA issues no grant of it without
  `require.step_up` or `require.gates`. HashBin asks DBA (`POST /api/v1/authorize`), and DBA asks
  the owner on another device (`require.step_up`). Until the owner answers, the request gets
  `403 step_up_required` with DBA's `gate_request`; retry with a fresh proof. An allow that no
  person answered (no gates, or passed by timeout) is `403 step_up_not_granted`. Holding the
  action offline counts for nothing. An account can turn step-up off (`dba_step_up`, under
  Accounts without Clerk), which gives `403 sign_in_method_disabled`.
- **Spending.** The tightest `limits.spend_usd_per_month` among its `hashbin:` grants becomes
  its `monthly_spend_limit_cents` (rounded down). Uploads, extensions, rate-limit purchases,
  alias purchases and renewals, and funded downloads all count against it.
- **Downloads.** With `downloads:spend`, `POST /api/downloads/sign` signs 256t.us links whose
  spending identity is the credential; a link never outlives the credential's expiry. Funded
  downloads are bounded by the account's download caps, the grant's spend cap and, if set, the
  credential's own download caps (Account Settings, or the route below). A link stops being
  funded once the credential is revoked at DBA or the account is unlinked.
- **Auto-renewals** paid through a credential stop once DBA revokes it or the version last
  presented here expires; presenting the renewed credential again resumes them.

## Grants that need DBA online

Grants with `require.step_up`, `require.gates`, `require.online` or `limits.uses`, and actions
whose hashbin.org catalog policy requires gates, can only be decided by DBA. When a route needs
such a scope, HashBin asks DBA (`POST /api/v1/authorize`, billed to the hashbin.org operator):

| Answer | Means |
|---|---|
| The route runs | DBA allowed it |
| `403 gate_pending` with `gate_request: { id, retry_after, deadline }` | The grant's gates have not approved yet. Retry after `retry_after` seconds with a fresh proof (DBA's SDK `fetchWithGates()` and `dba curl --dba-wait` do this) |
| `403 dba_denied` with `code` and `reasons` | DBA refused |
| `403 online_required` | HashBin has no DBA API key configured (`DBA_API_KEY`), so these grants cannot be used |

Only the scope the route needs is checked online; scopes allowed offline never are.

## Revocation

HashBin verifies credentials offline with DBA's keys, status lists (cached at most 5 minutes)
and the hashbin.org action catalog. DBA also pushes revocations to
`POST /api/dba/events` (signed `dba-event+jwt`, spec/events.md at DBA); every isolate picks
them up within 30 seconds. If DBA's keys, status lists or catalog cannot be fetched,
verification fails closed with `503 AUTH_DBA_UNAVAILABLE`. DPoP proofs are accepted once across
all isolates.

## Accounts without Clerk

A DBA account is enough to have a HashBin account ([plan](../done/dba_only_accounts.md)).
`POST /api/auth/dba/signin/start` returns `{ url, ticket }`. The browser keeps the ticket (an
encrypted record of the OIDC state, nonce and PKCE verifier, valid ten minutes) and goes to `url`.
DBA returns it to `/auth/dba/callback`, which posts `{ code, state, ticket }` to
`POST /api/auth/dba/signin/finish`:

- A DBA account already linked to a HashBin account signs in to that account.
- Any other DBA account gets a new account, `dba_<account>`, linked at once so it can pay through
  tally. Such an account cannot unlink DBA (`409 last_sign_in_method`).
- The answer is `{ session, expires_in, user_id, created }`. `session` is a 12-hour bearer token
  (`Authorization: Bearer hbs_…`) that counts as the account's own sign-in: it reaches account
  routes such as API keys, app approval and account deletion.
- Deleting the account, or changing API key scopes, needs a sign-in from the last 10 or 5 minutes.
  Logout ends the session at once.

HashBin pays DBA's login price; signing in is free.

Each account chooses its ways in: `GET /api/account/sign-in-methods` (session) and
`PUT /api/account/sign-in-methods` (account session) with
`{ methods: { clerk?, dba_signin?, dba_step_up? } }`.
- At least one method stays on (`400 last_sign_in_method`).
- Turning a method off ends its sessions at once, and refuses it afterwards
  (`403 AUTH_SIGN_IN_METHOD_DISABLED` for Clerk, `403 sign_in_method_disabled` for DBA sign-in).

## Signing in to HashBin pages with this browser

First sign in with Clerk and link your DBA account in **Account Settings**. Then sign out and
choose **Use this browser as a device** beside the regular sign-in button. (**Sign in with devicebasedauth.org**, beside it, is the account sign-in described under Accounts without Clerk.) Approve the
browser at DBA for `hashbin:session`; the browser generates its own non-extractable WebCrypto
key, stored in this origin's IndexedDB. The SDK is served from HashBin itself: official v1.4.0,
source-integrity checked and minified by `scripts/vendor-dba-sdk.mjs`, with the resulting asset
hash checked in tests. No SDK code is fetched from DBA at page runtime.

Later visits restore the device and verify its session with HashBin before opening protected
pages, without initializing Clerk. Requests get a fresh signed proof; the SDK handles DPoP
nonce challenges and gates, and renews at two thirds of the credential's lifetime. Revocation
or an unlinked account refuses the device, without silently using any existing Clerk session.
A verification outage also fails closed. **Sign Out** deletes this browser slot's private key;
it does not revoke other devices. Regular account sign-in remains available.

Uploads, account pages and publishing use the device transport. Account-sensitive operations
still need the regular account sign-in (see the device-session restrictions above); link and
unlink controls are hidden for device sessions. Credentials and proofs go only to this HashBin origin,
and authenticated device requests refuse redirects.

## Browser apps on any site

API calls carrying `Authorization: DBA` get CORS from any origin (no cookies; the key cannot be
exported from the page). Preflights on `/api/` that ask to send `DPoP` are allowed from any
origin. Other credentials still get CORS only on registered developer-app origins.

## Routes

| Route | Access | Does |
|---|---|---|
| `GET /api/auth/dba/link` | session | `{ linked, account, linked_at, issuer }` |
| `POST /api/auth/dba/link/start` | account session | `{ url }`: send the browser there; DBA returns it to `/auth/dba/callback` |
| `POST /api/auth/dba/link/finish` | account session | Body `{ code, state }` from the callback. `409 dba_account_linked_elsewhere` if another HashBin account holds the DBA account |
| `DELETE /api/auth/dba/link` | account session | Unlink; that DBA account's credentials stop working here at once |
| `GET /api/auth/dba/credentials` | session | `{ credentials: [{ credential_id, last_used_at, scopes, monthly_spend_limit_cents, spend_used_cents, expires_at, revoked, download_caps }] }`: credentials that have spent or signed downloads here |
| `PUT /api/auth/dba/credentials/{cid}/download-budget` | account session | Body `{ caps: { daily_cap_cents, monthly_cap_cents } }` or `{ caps: null }` |
| `POST /api/dba/events` | public (DBA-signed) | DBA's revocation webhook; `204` when applied |
| `POST /api/auth/dba/signin/start` | public | `{ url, ticket, expires_in }` (see Accounts without Clerk) |
| `POST /api/auth/dba/signin/finish` | public | Body `{ code, state, ticket }`; `{ session, expires_in, user_id, created, dba_account }` |
| `GET /api/account/sign-in-methods` | session | `{ methods, current, available }` |
| `PUT /api/account/sign-in-methods` | account session | Body `{ methods: { clerk?, dba_signin?, dba_step_up? } }` |

"Session" is the account's own sign-in or a device session; "account session" is the
account's own sign-in only.

## Errors

| Code | Status | Means |
|---|---|---|
| `AUTH_DBA_PROOF_INVALID` | 401 | Missing, wrong, stale or replayed DPoP proof (`dba_code` says which) |
| `AUTH_DBA_NOT_LINKED` | 403 | The credential's DBA account (`dba_account`) is not linked |
| `AUTH_DBA_UNAVAILABLE` | 503 | DBA's keys, status lists or catalog could not be fetched |
| `AUTH_KEY_REVOKED` / `AUTH_EXPIRED` | 401 | Revoked at DBA, or expired |
| `gate_pending`, `dba_denied`, `online_required` | 403 | See "Grants that need DBA online" |

## Operating it

- `DBA_ISSUER` (variable, optional): the issuer, default `https://devicebasedauth.org`. Local
  mode also accepts `http://localhost…`.
- `DBA_API_KEY` (secret, optional): a DBA API key of the hashbin.org audience owner, for online
  decisions. Without it, online-only grants answer `online_required`.
- `DBA_AUDIENCE_ACCOUNTS` (variable): the DBA account ids that may register this site, comma-separated.
  `GET /.well-known/dba-audience.json` publishes them with the action catalog, redirect URIs and
  revocation webhook ([DBA's setup file](https://github.com/curtcox/device-based-auth/blob/main/spec/audience-setup.md)).
- At DBA, as the hashbin.org audience owner: enter `hashbin.org` at
  <https://devicebasedauth.org/app.html#audiences>, choose Register, and apply the differences shown.
  Do it again when `src/api/audience-setup.js` changes. (Test the webhook with
  `POST /api/v1/audiences/hashbin.org/webhook-test`).
- Durable Objects: `DBA_LINKS` (DbaLink, backed up), `DBA_REVOCATIONS` (DbaRevocations) and
  `DBA_REPLAY` (DbaReplayCache).
- `DBA_DOMAIN_PROOF_KEY` (secret, optional) with `DBA_DOMAIN_PROOF_ORIGIN` (variable): lets an
  operator publish DBA's `dba-domain-proof/1` challenge at `/.well-known/devicebasedauth.json`
  (`DOMAIN_PROOFS`, DomainProofDO); see [Automated DBA domain ownership proof](dba-domain-proof.md).

CID-limited raw publishing and gate resource binding: [CID-bound uploads](cid-bound-upload.md).

Exact paid operation identity and durable dispatch claims: [Upload operations](upload-operations.md).
