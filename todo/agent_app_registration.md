# Let agents register apps (REST and MCP)

Task: `^B25` in TASKS.md. The owner accepted D1–D5 as recommended on 2026-12-16.

## The problem

On 2026-12-11 the owner asked a coding agent to register an app (Todo,
`https://curtcox.github.io/todo/`). It could not: the owner had to sign in with a browser, and the agent
filled in the form at `/developers` on their behalf. Every Fragment Kit app needs a client ID to save, so
this recurs with each new app.

| Way in | Today | Where |
|---|---|---|
| REST | `POST /api/developers/apps` exists, but takes only the account's own sign-in (`ACCOUNT_SESSION`). API keys, OAuth grants, DBA devices and connector tokens are all refused | `src/api-routes.js`, `src/auth/scopes.js` |
| MCP | No tool lists or registers apps | `src/api/mcp.js` |
| Command line | Nothing in `scripts/` | |

This was deliberate: [scoped_keys.md](scoped_keys.md) made developer apps "session-only (never delegable)",
grouped with API keys. But a registration is not a credential. Client IDs are public, there is no secret,
and an app can spend nothing until a user approves it. Changing an existing app's redirect URIs is
different: it can send that app's users and tokens somewhere else. So this plan delegates registering and
listing, and leaves changing and deleting with the owner.

## Decisions (accepted by the owner 2026-12-16)

| # | Question | Decision |
|---|---|---|
| D1 | May a scoped credential register apps, changing the "never delegable" rule in scoped_keys.md? | Yes, with a new `apps:register` scope, never included in a preset |
| D2 | May it change or delete an app, or turn on the hosted sandbox? | No. Those stay account-session |
| D3 | Who accepts the shared-origin risk when an agent registers? | The owner, when creating the credential, by naming the origins (`app_origins`, below). An agent never accepts it for them |
| D4 | How many apps may one account have? | 100 active, for every way of registering. There is no limit today |
| D5 | May an agent browser (Web Bot Auth) register over REST with an `apps:register` credential? | Yes, for `POST /api/developers/apps` only (see "Agent browsers"). Signed-in sessions and every other sensitive route stay refused |

## Design

**Scopes**, in `USER_SCOPES`:

- `apps:read`: list your registered apps. Allows `GET /api/developers/apps`.
- `apps:register`: register new apps. Allows `POST /api/developers/apps`. It is not a spending scope.

Both routes keep accepting the sessions they take now. The dispatcher's access list already lets any one of
several scopes in; check whether it can mix a scope with `ACCOUNT_SESSION`, and extend it if not. A
DBA device session must not gain `apps:register` implicitly from `hashbin:session`; only an explicit grant gives it.

**Agent browsers.** `POST /api/developers/apps` is `sensitive`, so `refuseAgent` answers agent traffic with 403
`agent_not_allowed` before authentication runs. Agents that don't identify themselves that way are unaffected,
and so are the MCP tools, since `/mcp` is not sensitive and `invokeRoute` doesn't repeat the check. Under D5,
this route's refusal moves after the access check and is skipped only when the caller is a delegated credential
that was granted `apps:register`. The account's own session, and all other sensitive routes, are still refused.

**`app_origins` caveat**, required on a credential holding `apps:register` (`apps:read` needs none, and lists all
the owner's apps): 1 to 20 exact HTTPS origins, such
as `https://curtcox.github.io`. Every redirect URI must be on one of them, otherwise `403 app_origin_not_allowed`.
The credential form shows the existing shared-origin warning for each shared origin and takes the owner's
acknowledgment there; it is stored with the caveat. An origin that becomes shared later fails with the
existing `shared_origin_acknowledgement_required` until the owner acknowledges it. A delegated caller's own
`shared_origin_acknowledged` is ignored.

DBA grants need a way to carry `app_origins`. If DBA cannot express it yet, deny `apps:register` to DBA
credentials (so the MCP tool works with HashBin OAuth only) and add a row to DBA's status for it.
(Since 2026-12-28 they can: the grant's `resources` name the origins, `src/auth/dba-app-origins.js`.)

**Safe to retry.** A delegated request whose name, redirect URIs (in any order), `logo_url` and `website_url` all
match one of the owner's active apps answers `200` with that app and `existing: true`, instead of making a
duplicate. The owner's own session always makes a new app, so separate clients with the same details stay possible.
The checks run in this order: `app_origins`, then an existing match, then the shared-origin
acknowledgement, then the app limit. So a retry still answers `200` after its origin becomes shared: it
creates nothing, and the app already exists there. A new app on that origin needs the acknowledgement. This must be decided
inside the Durable Object, so that two simultaneous requests make one app.

**MCP tools** in `src/api/mcp.js`, running the routes above as the other tools do:

| Tool | Scope | Arguments | Hints |
|---|---|---|---|
| `list_apps` | `apps:read` | none | read-only |
| `register_app` | `apps:register` | `app_name`, `redirect_uris` | not read-only, not destructive, idempotent |

`argumentProblem` handles only strings and integers, so it needs arrays of strings first. `register_app`
returns `app_id`; its description says the ID is public and goes in the app's config.

**Record.** Registering by a delegated credential adds an in-app security notification naming the app, its
origins and the credential, with a link to delete it.

## Steps

### Phase 1: REST

- [x] Record D1–D5 here, and amend the session-only list in `scoped_keys.md`
- [x] Scopes, the `app_origins` caveat, and route access, including the agent-browser exception (D5).
      Route access may mix a session level with scopes (`[ACCOUNT_SESSION, 'apps:register']`). `EXPLICIT_GRANT_SCOPES`
      keeps `apps:register` from device sessions and out of `DBA_ACTIONS`: DBA cannot carry `app_origins` yet
      (2026-12-28: a DBA grant that names its origins now gives it)
- [x] The app limit and safe retries in `src/durable-objects/application-registry.js`
- [x] Credential form, consent page and account page show the scopes and origins (`frontend/js/app-origins-field.js`)
- [x] Notification: `registered_by` on the app, a dashboard notice until dismissed, and a line in the app's details
- [x] Tests (`src/api/developer-apps.test.js`): allowed and refused for each credential kind; an origin not listed; a shared origin not
      acknowledged; a caller acknowledging for itself; a retry; a retry after its origin becomes shared, and a new app on it;
      a retry differing only in metadata; simultaneous retries; the app limit; changing and deleting still refused;
      an agent browser allowed with an `apps:register` credential, and refused with a session, without the scope,
      and on every other sensitive route
- [x] `docs/API.md` and its route index, OpenAPI, `docs/api-keys-setup.md`, `docs/browser-client-safety.md`

### Phase 2: MCP

- [x] Array arguments, `list_apps`, `register_app`, and tests
- [x] `npm run docs:generate` for `frontend/mcp/tools.json`; the tool table in `docs/devicebasedauth.md`
- [ ] Have devicebasedauth.org copy the new catalog and offer `apps:read` when connecting a client (task `^dba-apps-catalog`, DBA's repository).
      And `apps:register`, since 2026-12-28, with the origins as the grant's `resources`

### Phase 3: Command line

- [x] `scripts/register-app.mjs --name Todo --redirect https://…/`, using an API key from the environment;
      prints only the client ID, so a script can use it
- [x] Mention it on `/developers`, in `scripts/README.md` and `docs/developer-apps-api.md`
- [ ] Mention it where Fragment Kit's docs say to register an app (Fragment Kit's repository, not this one)

### Phase 4: Find the other gaps

- [x] A test listing every route an account holder can use, requiring each to have an MCP tool or a written reason
      not to (for example, "creates credentials" or "ends the account"). Put the list in `docs/`, and add
      a STATUS row for any gap worth closing
      Done: `docs/mcp-coverage.md` and `src/api/mcp-coverage.test.js`; the gaps are task `^mcp-gaps`

## Done when

Left (task `^B25-prod`): the owner makes the credential once and the production check below is run.

With a credential the owner set up once, and no browser, an agent registers an app on an allowed origin in
production both by `POST /api/developers/apps` and by the MCP tool, and a page on that origin saves with the
returned client ID. Registering on any other origin, and changing or deleting an app, are refused.

Setting up that credential still takes the owner's sign-in once. That is intended.
