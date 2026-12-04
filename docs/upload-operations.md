# Single-dispatch upload operations

The operation endpoint is `POST /api/content/:cid/operations/:id`. GET on the same path reads
its receipt without claiming, charging, writing, extending retention or consuming a write use.
POST needs `content:write`; GET needs `uploads:read`. Both require the three query parameters
`retention_months`, `max_cost_cents` and `content_type` exactly once. Whole decimal numbers
are canonical. The media type is lower-case and has no parameters. Raw POST bytes must match
the CID and the Content-Type header must match the declared media type.

The DBA resource is the canonical relative URL, with query fields in that order and the media
type URL-encoded. It is at most 256 characters. The resource includes the CID, random UUID
operation ID, retention, price ceiling and media type. Both scope matching and online gates use
this exact resource. A CID-only credential cannot reach this endpoint. Read-only grants for
one operation cannot read the upload list or another operation. DPoP also binds method/path.

GET returns `{ account_id, operation }`, with operation null when unknown. This identifies the
current account without creating any record. Pin account_id before POST. POST requires an
additional `expected_account` query field; GET also checks it if supplied. It is an account
check, outside the resource: the authenticated account owns the operation namespace and must
match the caller's pinned account. A mismatching account is refused before mutation.

An operation record has `version: 1`, `id`, `cid`, `retention_months`, `max_cost_cents`,
`content_type`, `state` and `receipt`. State is unconfirmed until a successful final receipt
is durably stored. Stored receipts contain exactly cid, size_bytes, cost_cents and expires_at.
Successful POST returns HTTP 201, the same account/operation object and the first publishing
charge as top-level cost_cents. GET does not report that historical charge as a new charge.

UserProfile serializes claims by operation ID. One durably saved claim authorizes one dispatch,
after body/CID/type/price validation and before any mutation. A repeated or concurrent POST
returns HTTP 409 and cannot dispatch again, whether the first dispatch succeeded, failed or
lost its reply. Reusing the ID with different semantics conflicts. Claims never expire or get
reset. The account stores at most 100 records; capacity refuses new claims instead of evicting
replay protection. Existing records remain readable. The internal dispatch token never leaves
the service. Automatic model publishing steps are not run by this endpoint.

This is at-most-once dispatch, not guaranteed completion. Authorization can already consume
its use before the upload rejects a body or capacity. A crash after claiming, a partial paid
effect or a failed final receipt commit stays unconfirmed. There is no automatic retry or
claim-reset API. Reading a public CID cannot reconstruct a missing original payment receipt.
Uncertain dispatches need investigation rather than another POST. Existing ordinary upload
routes retain their behavior; a new operation ID is a new paid action.

This does not enforce circles across account sessions, native API keys, OAuth, unlinking or
recovery. P2PMFA uses only invented public practice bytes until account-wide protection is
implemented and reviewed. This branch is not deployed to production.
