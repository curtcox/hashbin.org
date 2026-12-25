# The HashBin protocol, version 1

How a client stores content for a paid period, extends it, has a user approve a third-party
app's upload, and names content. Any server that follows this document can stand in for
hashbin.org. The conformance tests are the JSON files in [`vectors/`](vectors/); where this text
and the vectors disagree, one of them has a bug.

MUST, MUST NOT, SHOULD and MAY have their usual meanings (RFC 2119). Downloads, funded download
leases, disputes and accounts are outside this version; [docs/API.md](../docs/API.md) describes
them as HashBin implements them.

## Content addresses

Content is named by its [256t](https://256t.org) CID, computed from the bytes alone. The same
bytes always have the same CID, whoever uploads them. Content of 64 bytes or fewer is carried
inside its CID.

## Requests and errors

- Requests that act for a user carry that user's credentials. How a user signs in is not part of
  this version; the vectors name identities and leave signing in to the test adapter.
- A request that needs a user and has no credentials is `401`.
- Errors are JSON objects with an `error` string. Where this document names an error code, the
  server MUST use exactly that string. Receivers MUST ignore fields they do not know.
- Money is reported in integer micro-dollars (`*_microdollars`). Version 1 also reports whole
  cents (`*_cents`); clients SHOULD use micro-dollars. `cost_cents` is a whole number, rounded up from
  `cost_microdollars`, which is the exact charge.

## Upload: `POST /api/content`

The body is the raw bytes, and `Content-Type` is stored with them. Query parameters:

- `retention_months`: whole months from 1 to 120. Default 1. Anything else is `400`.
- `max_cost_cents`: optional ceiling, a non-negative integer in decimal digits. Anything else is
  `400 invalid_max_cost`. If the price is higher, the server MUST answer
  `409 max_cost_exceeded` with `cost_cents` and `max_cost_cents`, and MUST NOT charge or store.

A new upload answers `201`:

```json
{ "cid": "…", "size_bytes": 1344, "expires_at": "2027-01-14T13:24:59.020Z",
  "cost_cents": 1, "cost_microdollars": 504, "balance_microdollars": 9999496, "url": "…" }
```

- `cid` MUST be the 256t CID of exactly the bytes received.
- `expires_at` is `retention_months` calendar months after the upload.
- The price is taken from the uploader's balance; `balance_microdollars` is the balance after it.
- Content of 64 bytes or fewer costs nothing.

Uploading bytes that are already stored answers `200` with the same `cid`. It MUST NOT store a
second copy: it extends the existing retention by `retention_months` (from the current expiry)
and charges the uploader for that, as in an extension.

## Retention

`GET /api/content/{cid}` is public. It answers `200` with at least `hash_256t`, `size_bytes`,
`content_type`, `expires_at` and `retention_months`, or `404` for a CID nobody stored.

`POST /api/content/{cid}/extend` with `{ "additional_months": n }` adds `n` calendar months to the
current expiry. Any signed-in user may extend any stored content and pays for it. It answers
`200` with `cid`, `expires_at`, `months_added`, `cost_microdollars` and `balance_microdollars`.

- `n` below 1 is `400`. An unknown CID is `404`.
- Retention prepaid more than 120 months beyond now is `400 retention_cap`, and nothing is charged.

## Publish approval

Publish lets a third-party app hand a user content to store without ever holding a credential
for the user. The user reviews the exact bytes and price on the server's own page, then approves.

Apps register their exact redirect URIs. `GET /api/publish/app?client_id=…&redirect_uri=…` is
public and answers `200 { app_id, app_name, redirect_uri, origin_warnings }` for an active app
and one of its registered redirect URIs, and `400 invalid_client` otherwise.

`POST /api/publish?client_id=…&redirect_uri=…&retention_months=…` with raw bytes, signed in as
the user, is the **review**. It MUST NOT store or charge. It answers `200`:

```json
{ "cid": "…", "size_bytes": 1344, "retention_months": 2, "cost_cents": 1,
  "cost_microdollars": 542, "balance_cents": 999, "balance_microdollars": 9999496, "approval": "<opaque>" }
```

- An unknown app or redirect URI is `400 invalid_client`. Multipart bodies are
  `400 invalid_content_type`, so that the approval always binds the stored bytes.
- Bodies are 1 byte to 5 MiB.

`POST /api/publish` with the same bytes, the same `Content-Type`, the same user and
`X-HashBin-Approval: <approval>` is the **approval**. It stores the content as an upload and
answers as `POST /api/content` does.

- The approval is valid for five minutes and MUST be used at most once: the second use is
  `409 approval_used`.
- An approval the server did not issue, or an expired one, is `400 approval_expired`.
- Other bytes, another content type or another user is `400 approval_mismatch`, and nothing is
  stored.
- If the price has changed since the review, the answer is `409 price_changed`.

## Aliases

An alias is a name for a CID. Names are 1–63 lowercase ASCII characters, beginning and ending
with a letter or digit. Uppercase is folded to lowercase.

`GET /api/aliases/{name}` is public. It answers `200` with `name`, `status` (`free`, `owned`, …),
`cid`, `paid_through`, `listing_price_cents`, `yearly_price_cents` and `history`, and `is_owner`,
which is true only when the caller owns the name. It MUST NOT disclose the owner's account.

`POST /api/aliases/{name}/claim` with `{ cid, years, request_id }` buys a free name for `years`
years and points it at `cid`, answering `201` with the name's state.

- `cid` MUST be a complete CID: otherwise `400 invalid_cid`.
- A name someone else owns is `409 name_taken`.
- The same `request_id` repeated by the same user MUST give the same answer and MUST charge only
  once. A client reuses a `request_id` only to retry exactly the same request.

`PUT /api/aliases/{name}/value` with `{ cid }` repoints the name. Only the owner may: anyone else
gets `403`.

`GET /api/aliases/{name}/resolve` answers `{ cid, source }`, where `source` is `global` or
`personal`. An unknown or unclaimed name is `404`. Resolution MAY be up to 60 seconds stale,
including a cached `404`.

### Personal aliases

`POST /api/user/aliases/personal` with `{ name, cid, months, request_id }` gives the signed-in
user their own value for a name, whoever owns it globally. While it lasts, that user's resolve
answers `{ cid, source: "personal" }`; everyone else still gets the global value.
`DELETE /api/user/aliases/personal/{name}` removes it, and `GET /api/user/aliases` lists the
user's aliases under `personal` and `global`.

`PUT /api/user/aliases/personal/{name}` with `{ cid, expected_cid }` repoints it only while it
still points at `expected_cid`. Otherwise it MUST change nothing and answer `409 alias_changed`
with `current.cid`. If it already points at `cid` the answer is `200`.

### Selling

The owner lists a name with `PUT /api/aliases/{name}/listing` `{ price_cents }`.
`POST /api/aliases/{name}/buy` with `{ price_cents, request_id }` buys it at exactly the listed
price. Any other price is `409`, and nothing is charged or transferred.

## Conformance vectors

Each file in `vectors/` is a suite in format `hashbin-http-v1`:

```json
{ "format": "hashbin-http-v1", "vectors": [ { "id": "…", "says": "…", "steps": [ … ] } ] }
```

Each vector runs on its own, in order, against a fresh set of identities. A step is one request:

| Field | Meaning |
|-------|---------|
| `as` | Identity making the request (`alice`, `bob`, …); absent means no credentials |
| `method`, `path` | Request line; `path` may carry a query |
| `json` | JSON body, sent as `application/json` |
| `text`, `repeat` | Text body, repeated `repeat` times, sent as `text/plain` unless `type` says otherwise |
| `headers` | Extra request headers |
| `expect` | `status`, and a partial `body`: listed fields must match, others are ignored |
| `capture` | Saves response values (`"cid": "body.cid"`) as variables for later steps |

`{{name}}` in any string is replaced by a variable. A string that is only one variable takes its
type, so `"{{before}}"` can match an integer. `{{run}}` is unique to each run of a vector, so
names, apps and content never collide with an earlier run.

Expected values may be matchers:

| Matcher | Passes when the value is |
|---------|--------------------------|
| `{"$type": "string" \| "integer" \| "time"}` | of that type (time is an ISO-8601 string) |
| `{"$min": n}` | an integer of at least `n` |
| `{"$not": v}` | anything but `v` |
| `{"$absent": true}` | missing |
| `{"$cid_of_request": true}` | the 256t CID of this step's request body |
| `{"$months_after": {"from": t, "months": n}}` | `n` calendar months after `t` (or now), within 3 days |

A test adapter supplies three things: the server's origin, request headers that sign in as an
identity (a new one MUST be created with at least $5.00 of balance and the right to register an
app), and the 256t CID function. [`run-vectors.mjs`](run-vectors.mjs) is a runner that takes such
an adapter; [`scripts/check-conformance.mjs`](../scripts/check-conformance.mjs) is HashBin's.
