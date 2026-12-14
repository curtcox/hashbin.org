# Funded downloads on 256t.us: API

Split out of [API.md](API.md), which links here.

Downloads use the file's included or purchased allowance first. With an explicitly
enabled account budget, and key/grant caps where applicable, the requester pays
after that allowance runs out. The price for each GET, HEAD and cache hit is
$3 per million requests (300 uc, `GET /v1/prices`), whatever the size.
Each lease (up to 250 requests for 60 seconds) is charged at least 12,806 uc (`MIN_LEASE_CHARGE_UC`).
Amounts in budget spending fields are integer micro-cents (1 cent = 1,000,000 uc).
Daily and monthly caps are whole cents, in UTC calendar windows.

| Endpoint | Body / result |
| --- | --- |
| `GET /api/downloads/budget` | Account caps (`null` means off), key/grant caps, `spend`, `float_uc`, balance |
| `PUT /api/downloads/budget` | `{ "account": { "daily_cap_cents": 25, "monthly_cap_cents": 200 } }`; use `account: null` to disable |
| `PUT /api/auth/apikeys/:id/download-budget` | `{ "caps": { "daily_cap_cents": 10, "monthly_cap_cents": 100 } }`; `caps: null` disables |
| `PUT /api/oauth/grants/:id/download-budget` | Same caps; the grant's existing monthly spending limit also applies |
| `POST /api/downloads/sign` | `{ "cids": ["<cid>"], "expires_in": 3600 }`; 1–100 CIDs, expiry 1–604800 seconds; returns `urls: [{cid,url}]` and `expires_at` |
| `POST /api/downloads/session` | `{ "cid": "<optional redirect CID>" }`; returns a 60-second handshake `url` to navigate to |
| `GET /api/downloads/sessions` | Lists browser sessions and sessions backing account signed links |
| `DELETE /api/downloads/sessions` | `{ "session_id": "..." }`; revokes within 60 seconds |

Management endpoints require the account's Clerk session (LocalDev in local mode).
Signed URL minting also accepts an API key or an OAuth token with `downloads:spend`.
API keys and grants cannot increase their own or the account's caps. Account signed
links use revocable sessions listed on the account page. Key/grant signed links spend
from the minting key/grant and stop working when it is revoked. A valid credential
whose budget cannot cover the request falls back to anonymous limits with
`X-Budget: exhausted`.

API keys (`hbk_…`) need the `downloads:spend` scope to fund downloads, and
`POST /api/auth/apikeys` accepts optional `download_budget` with daily/monthly caps. A
key's or grant's `cids` caveat limits which content it may fund, and its monthly
spending limit applies to download leases too. Configure `DOWNLOAD_TOKEN_SECRET` before
creating keys. It must match across both Workers; changing it invalidates existing keys,
signed links, and download sessions.

- Header identity: `GET https://256t.us/a/<cid>[.ext]` with
  `Authorization: ApiKey hbk_...`, `X-API-Key: hbk_...`, or
  `Authorization: DPoP <OAuth-access-token>` plus a valid `DPoP` proof with
  `downloads:spend`. Unbound raw/legacy OAuth tokens use `Authorization: Bearer …`. Bound
  tokens cannot use the bearer path. Proof `htu` names the actual content-host URL.
- Signed link: `GET https://256t.us/s/<token>/<cid>[.ext]`. The signature binds the
  CID and spending identity. Use these for cross-site embeds.
- Browser identity: navigate to the handshake URL. It sets the HttpOnly, Secure,
  SameSite=Lax, Path=/ `__Host-hb_dl` cookie for up to 30 days, then redirects to
  `/a/<cid>`. Cookies work on direct navigation; credentialed CORS is not enabled.
- `OPTIONS` supports GET/HEAD and `Authorization, X-API-Key, DPoP` with wildcard origin.

`X-Budget` is `file`, `funded`, `anon`, or `exhausted` and is exposed to CORS callers.
Funded requests bypass the content Worker's per-IP and cost-brake limits. The strict
no-429 promise requires the `/a/` or `/s/` WAF exemption described in
[Cost safety](cost-safety.md). Plain paths remain subject to the zone WAF. Invalid
credentials get 401; unavailable/deleted/expired files get 404, disputed files 451,
and DO failures, invalid required safety state or the hard stop 503. Hashbin.org API limits are unchanged.

Whole cents are debited into reusable spending credit as `download_spend`
transactions. Leases consume this credit and reserve cap usage before delivery.
Direct credentials and signed URLs for the same spending identity and request
price share paid leases; each credential remains independently validated.
Unreported lease remainders stay spent (up to 250 requests per outstanding lease;
$0.00075 whatever the size). Returned remainders restore
credit and applicable caps. At UTC month rollover, whole cents of unused credit
return as `download_refund`; a fractional cent stays available as spending credit.
Cap changes and revocations apply on the next lease, within 60 seconds.

