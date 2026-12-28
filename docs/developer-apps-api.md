# Developer app endpoints

Part of the [API reference](API.md); the route index there lists each route's access.

Manage OAuth apps for third-party publishing (see `/developers` and `/developers/apps`). Your own
sign-in does everything here; an API key or app grant may only register (`apps:register`) and list
(`apps:read`).

- `POST /api/developers/apps`: register `{app_name, redirect_uris[], logo_url?, website_url?}` and get
  `client_id` (apps are public PKCE clients, with no secret). An account may have at most 100 active
  apps (`409 app_limit_reached`).
- `GET /api/developers/apps`: your apps. Each has `run` (hosted sandbox settings) and `safety`, the latest
  safety check as `{checked_at, fix, consider, unreadable}` counts, or `null` if it never ran;
  `registered_by` names the key or grant that registered it (`null` if you did), and
  `registration_acknowledged` whether you dismissed the dashboard notice about it
- `GET /api/developers/origins/warnings?origin=…&origin=…`: which of up to 20 origins are shared
  (`{warnings: [{origin, known_shared_host, apps}]}`), for forms that name `app_origins`
- `PATCH /api/developers/apps/{app_id}`: change `app_name`, `redirect_uris`, `logo_url`, or `website_url`;
  `{registration_acknowledged: true}` dismisses the notice about an app a key or grant registered
- `DELETE /api/developers/apps/{app_id}`: delete the app. Users can't authorize it anymore, refresh
  tokens stop working, and issued access tokens expire within an hour.

Redirect URIs must be `https://` (or `http://localhost` / `http://127.0.0.1` for development), or a native app scheme named after a reversed domain such as `org.example.app://oauth` (RFC 8252), and have no fragment; at most 10.
App names are 1–100 characters. Apps you don't own answer 404.

**Registering with a key or app grant** (`apps:register`). The owner names the origins when making
the credential (the `app_origins` caveat; on the consent page for an app grant, which may suggest
them with an `app_origins` authorize parameter; at devicebasedauth.org for a
[DBA grant](devicebasedauth.md#what-a-credential-may-do)) and accepts any shared ones there. Then:

1. Every redirect URI must be on one of `app_origins`, or `403 app_origin_not_allowed` (native app
   schemes and `localhost` never are).
2. A request whose `app_name`, `redirect_uris` (in any order), `logo_url` and `website_url` match one
   of your active apps answers `200` with that app and `"existing": true`, so retries are safe.
3. A shared origin the owner did not accept on the credential answers
   `400 shared_origin_acknowledgement_required`; the caller's own `shared_origin_acknowledged` is ignored.
4. Then the 100-app limit.

From a script: `HASHBIN_API_KEY=hbk_… node scripts/register-app.mjs --name Todo --redirect https://you.github.io/todo/`
prints only the client ID. An AI client uses the MCP tool `register_app` (with `list_apps`).

The app records the credential (`registered_by`) and your dashboard lists it until you dismiss it.
An agent browser (Web Bot Auth) may call this route with such a credential, and no other sensitive route.
