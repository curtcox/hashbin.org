# Local Development (Fully Offline)

This guide describes how to run HashBin.org entirely locally without external services (Clerk or Cloudflare production infrastructure).

## Prerequisites

- Node.js 22+
- npm

## Quick Start

```bash
npm install
cp .dev.vars.example .dev.vars   # then replace the placeholder secrets with random values
npm run dev:local
```

The app runs at `http://localhost:8787`. `.dev.vars` sets the local signing secrets and
`ADMIN_USER_ID` (see the comments in `.dev.vars.example`).

## Local Authentication

Local mode replaces Clerk with a lightweight username prompt:

- Click **Sign In** in the UI and enter a username.
- API calls can use the header:

```
Authorization: LocalDev <user_id>
```

User IDs are free-form strings (up to 256 characters).
New local users start with $10.00 of play money in the local tally (once it knows hashbin: see
Local Payments).

## Local Payments

Money is kept by tally. Run a local tally first (`npm run dev:local` in `../tally`, which listens
on http://localhost:8790, `TALLY_ORIGIN` in `wrangler.local.toml`). Unlinked local users pay from
the local tally account `local_<user_id>`; a user who links devicebasedauth.org pays from that
account instead. A fresh local tally does not know hashbin yet: register it once and put its
service key in `.dev.vars` as `TALLY_KEY`, then restart `npm run dev:local`. Without a key every
local balance reads $0.00 and paid actions fail closed.

```bash
curl -X POST http://localhost:8790/v1/admin/services \
  -H "Authorization: LocalDev local-operator" -H "X-Operator-Key: local-operator-key-not-secret-0000" \
  -H "Content-Type: application/json" --data '{"id": "hashbin", "name": "HashBin"}'
```

The answer's `service_key` is shown once; send `{"id": "hashbin", "rotate_key": true}` for a new
one. Add play money with the dev deposit endpoint:

```bash
curl -X POST http://localhost:8787/api/balance/dev-deposit \
  -H "Authorization: LocalDev demo_user" \
  -H "Content-Type: application/json" \
  --data '{"amount_cents": 1000}'
```

This tops up the local tally account and moves the money into its hashbin allowance.
For disposable acceptance checks without a sibling checkout, run
`node scripts/fake-tally-server.mjs 8791` and pass
`--var TALLY_ORIGIN:http://127.0.0.1:8791 --var TALLY_KEY:tly_hashbin_test` to the local Worker.
This fixture binds loopback only and keeps all money in memory. The browser and isolated funded
test runners start it automatically; API tests read `TALLY_ORIGIN` for settlement assertions.
Alias sale proceeds go into the seller's hashbin allowance as spend-only credit, not their shared tally
balance.

## Local OAuth

Hosted Publish approvals, DPoP nonces and OAuth exchanges are signed with `OAUTH_SIGNING_KEY`
from `.dev.vars`; without it they fail with HTTP 500 (`/oauth/authorize` reports
`server_misconfigured`). API keys likewise need `DOWNLOAD_TOKEN_SECRET`.

Approve a request without the browser by posting the authorize URL's query parameters as JSON to
`/oauth/authorize` with `Authorization: LocalDev <user_id>` and `Accept: application/json`; the
response's `redirect_to` is the callback URL. See [publishing from the command line](publishing-from-the-command-line.md).

### Browser save-flow checks

Register an app on the local server with the exact callback URI, acknowledging shared-origin
risk if another local app uses the same origin. Set the browser SDK's `baseUrl` and
`contentBaseUrl` explicitly: its API default is `https://hashbin.org`, regardless of the
client page's origin.

With the local server running, `npx playwright test frontend/tests/browser-client-safety.spec.js`
checks hosted popup/redirect publishing, reload recovery, allowance consent, DPoP saves,
disconnect, framing headers and SRI. `npm run test:funded:local` independently starts and
cleans up an isolated main/content Worker pair with matching throwaway secrets and bindings.
Never use production signing material in these commands. Local auth cannot validate real
Clerk/social sign-in or a browser's tracking-prevention behavior.

## Helpful Endpoints

- `GET /health` — confirms the server is running and shows `environment: "local"`
- `GET /api/config` — returns `isLocalMode: true` and `authMode: "local"`

## Debugging Tips

- Wrangler local state is stored in `.wrangler/state`.
- Use `npm run dev` to compare behavior against production-like mode.
- If UI auth doesn’t appear, refresh and ensure `/api/config` is reachable.

## Local Test Script

Run a basic local check (server must already be running):

```bash
scripts/test-local-mode.sh
```
