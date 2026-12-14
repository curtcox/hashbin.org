# DBA-only accounts

Task `^dba-only-accounts` (PRINCIPLES.md §9.2). HashBin must work with a devicebasedauth.org (DBA)
identity alone, with Clerk an optional way in.

Today an account can only be created by signing in through Clerk. DBA device credentials act for a
Clerk account only after that account links its DBA account. Device sessions never reach
`ACCOUNT_SESSION` routes (minting API keys, approving apps, OAuth grants, deleting the account).

## Owner decisions (2026-12-14)

- **Support both ways of proving the account owner** without Clerk, and let each account turn
  either off:
  1. **Sign in with devicebasedauth.org**: DBA's OpenID Connect sign-in (PKCE, ES256 ID token,
     `sub` = DBA account). It counts as the account's own sign-in, like a Clerk session.
  2. **Step-up device grant**: a device credential whose `hashbin:account` grant carries
     `require.step_up` reaches account routes. Each such request is authorized online, so DBA asks
     the owner on another device, and revoking the device still ends everything it can do.
- **HashBin absorbs DBA's login price** as an operating cost; signing in stays free for users.

## Design

### D1. DBA sign-in (a second sign-in provider)

- `src/providers/sign-in/dba.js` beside `clerk.js`. It reuses `dbaOidcClient` (same client id
  `hashbin.org` and callback `/auth/dba/callback` as account linking).
- `POST /api/auth/dba/signin/start` (public) answers `{ url, ticket }`. The ticket is the OIDC
  state, nonce and PKCE verifier, encrypted (AES-GCM, key derived from `OAUTH_SIGNING_KEY`) and
  valid ten minutes. The browser keeps it in sessionStorage. DBA's codes are single-use and live
  60 seconds, so nothing server-side is needed for single use.
- `POST /api/auth/dba/signin/finish` (public) with `{ code, state, ticket }`:
  - a DBA account already linked to a HashBin account opens that account;
  - otherwise a new account `dba_<account>` is created and linked at once, so it can pay through
    tally straight away.
  - It answers `{ session, expires_in, user_id, created }`.
- **HashBin sign-in sessions** (`src/auth/sign-in-sessions.js`): bearer `hbs_<jwt>` signed with
  `OAUTH_SIGNING_KEY`, 12 hours, recorded in the profile Durable Object under `signin:<sid>`, so
  logout, account deletion and turning the method off end it at once. Middleware treats it as the
  account's own sign-in (`authMethod: 'dba_signin'`); `auth_time` drives freshness checks.
- Accounts made this way have no Clerk user. Freshness checks that asked Clerk (API key update,
  account deletion) use `auth_time` instead: at most 5 minutes old.

### D2. Step-up device grants

- A new action `hashbin:account` in the DBA catalog (`DBA_ACTIONS`). A credential that holds it only
  with `require.step_up` gets `account` in `dba.onlineScopes`.
- For an `ACCOUNT_SESSION` route, `authorizeDbaOnline` asks DBA for `account`. DBA answers
  `step_up_required` until the owner approves on another device, then allow. Only then is the
  request treated as the account's own sign-in (`user.accountSession = true`), for that one
  request.
- A grant that holds `hashbin:account` without `require.step_up` is refused for account routes.
  Offline possession must never be enough.

### D3. Per-account sign-in methods

- The profile holds `sign_in_methods: { clerk, dba_signin, dba_step_up }`, all `true` by default.
- `GET /api/account/sign-in-methods` (session) and `PUT` (account session) with at least one left
  on.
- Turning a method off refuses it at once:
  - Clerk sessions: `403 sign_in_method_disabled`;
  - `hbs_` sessions: all are revoked, and finish refuses;
  - step-up: `authorizeDbaOnline` refuses.
- Turning off the method of the current request is allowed only while another stays on.

### D4. Frontend and docs

- The sign-in menu offers "Sign in with devicebasedauth.org". The callback page tells sign-in from
  linking by the ticket in sessionStorage. `auth-loader.js` uses an `hbs_` session (in
  localStorage) before Clerk.
- Account Settings shows and changes the sign-in methods.
- Docs: docs/devicebasedauth.md, docs/API.md (routes), privacy and Terms wording that says
  accounts come from Google or GitHub.
- Remove the §9.2 deviation from AGENTS.md.

## Operator steps (who:curt)

- At devicebasedauth.org, the `hashbin.org` audience already registers
  `https://hashbin.org/auth/dba/callback` for linking. Sign-in uses the same client, so no new
  registration is needed. Confirm DBA charges the login price to the operator account.
- Add `hashbin:account` to the `hashbin.org` action catalog at DBA, ideally with a policy that
  requires gates, so DBA itself sends it online. HashBin already refuses it offline and requires an
  answered gate either way. Step-up also needs `DBA_API_KEY`, which online grants need already.

## Done when

A person with only a DBA account can:
- sign in at hashbin.org, top up and upload;
- mint an API key and approve an app;
- delete the account;
- turn Clerk or either DBA method off for their account.

All of this works without Clerk configured, and the unit and local API tests cover each path.
