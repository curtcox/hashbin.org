# Persistent account circle checkpoint (S24 / P2PMFA S4)

Local-only opt-in account protection for **publishing and retention extension**. It does not
protect all HashBin spending, other accounts, payment systems or a person from opening a new
account. No production activation or P2PMFA staged-call acceptance is claimed.

## Activation and consent

1. Sign in with the account's own session and link its original DBA account through OIDC.
2. `POST /api/account/circle/prepare` with `{ "gate": "gate_…" }` obtains the current DBA bind
   quote and saves an exact draft: HashBin account, original DBA account/issuer, gate, binding
   UUID and protected scopes. Repeating the same preparation preserves its identity.
3. Open `/circle.html` with the account’s own sign-in to prepare or restore the draft, then save or copy its public setup JSON. The file has identifiers and the quoted fee, never credentials, keys or a private roster. DBA device sessions cannot prepare it. Review that exact account, gate and price. Enroll a DBA device with
   `hashbin:circle:manage` for the returned `service-circle:<binding>:<gate>:<account>` resource.
4. Explicitly `POST /api/account/circle/activate` using that device's credential and a fresh
   DPoP proof. Body: `binding`, `expected_account` (the HashBin ID), `consent: true` and
   `max_cost_microdollars`. A serialized pending binding is saved **before** contacting DBA.
   DBA separately charges its quoted initial fee. This checkpoint uses the fixed DBA price;
   a future dynamic price requires a provider-enforced cap in the bind contract.
5. Only an exact original-account, no-cache binding and active policy can confirm activation.
   The circle must have at least two approvers, a minimum fifteen-second wait, enough active
   receiving approvers, and no pending weakening or notice.

Preparation/activation need `ENVIRONMENT=local` or, in production, the variable `CIRCLE_ACTIVATION = "on"` (off by default; otherwise they return 404 and `GET /api/account/circle` says `available: false`). Set `DBA_API_KEY`
to a funded verifier key owned by HashBin's registered audience operator. The vendored verifier
forwards `service_circle` to DBA's binding/authorization endpoints. It is copied unchanged
from device-based-auth `main` at `cf8ba8d8efe62d3a18e832b0f6a0ccbbe80ee883` (B19 circles, frame 1.5).

## Recovery and release

`GET /api/account/circle` shows the saved draft and state. It sends no provider request.
`POST /api/account/circle/check` separately contacts the **saved original issuer/account**
using the operator key. It can confirm a lost successful activation without another bind,
and record a completed announced release. Missing status, 404, timeout, stale time, changed
identity or failed local writes leave the barrier in place. Pending is protective, including
across a cold restart. There is no local cancel/reset endpoint for a pending or active binding.
The P2PMFA app never retries an attempted activation automatically. An unresolved pending binding
requires original-account status review; preparing another draft cannot reset it.

Only DBA's authenticated original binding status can mark it released. Starting a release in
DBA does not release HashBin early: the full announced day remains enforced, including after
alarm delay. Canceling the change keeps the binding active. A later outage cannot erase the
saved barrier. Release records cannot regress to active or change their original creation or
release time. The service retains the record in the profile; future activation gets a new UUID.

For delegated app review, `hashbin:circle:read` reads only an exact attachment via
`GET /api/account/circle/:binding?expected_account=:account`. Adding `/review` contacts
the original DBA status endpoint and returns the exact release announcement or full-day deadline
without changing saved enforcement. `hashbin:circle:check` alone permits an explicit
`POST /api/account/circle/:binding/check?expected_account=:account`, with body
`{binding,expected_account}`, to record that original status. All three use the exact
`service-circle:<binding>:<gate>:<account>` resource. Neither scope grants session, management,
publishing, release-request or release-cancellation powers. Unrelated changes are never labelled
as this attachment's release. Missing or malformed provider release metadata fails closed.

## Every credential meets the barrier

The dispatcher reads current account state before protected routes, including ungated DBA
grants issued before activation. Local/Clerk sessions, native API keys, OAuth tokens,
connector/access tokens and `hashbin:session` cannot waive it. A protected action requires a
DPoP device from the original account and a fresh uncached DBA online decision carrying the
saved service binding. DBA appends the mandatory circle to the action's original constraints;
quorum, minimum wait, deny timeout and single-use approval remain authoritative at DBA.

Protected publishing uses the existing exact-operation endpoint. CID, retention, cost cap,
content type and operation ID are in the approval subject. Raw bytes must still match before
storage or debit. Broad legacy, CID-only, `/api/publish`, MCP, import and living-document paths
cannot supply an exact publishing operation and are refused on a bound account, including
when they call the upload handler internally. Retention extensions approve the exact CID,
additional months and caller's cap (`retention:<cid>:<months>:<cap-or-uncapped>`).

The upload/extension handlers independently reread account state and obtain serialized
admission before an effect. A stale unbound authentication snapshot is insufficient. The
permit belongs to one Request and exact binding/action/resource; no online allow is cached.
Admission is the boundary: activation cannot recall an operation already admitted before it.
The existing durable publishing operation still prevents a repeated paid dispatch.

Ordinary profile edits, unlinking or replacement of the original DBA link cannot erase the
binding. Account moves refuse either bound account. Source freezing and destination restore
checks serialize against concurrent activation; bound snapshots cannot be overwritten by an
older unbound backup. Deletion/alias-close starts are refused while bound. After a completed
release is checked, ordinary account operations can proceed. Operator database tampering is
outside this threat model; restoring into a genuinely empty replacement storage requires
current backups, including bindings.

## Verification and remaining work

Provider requests use manual redirect handling and reject non-success replies before trusting JSON.
Unit tests exercise exact consent, provider identity/time/status substitution, failed writes,
lost replies, cold state, stale admission, relinking, moves/restores and alternate credentials.
The P2PMFA pinned four-Worker scenario supplies actual OIDC, binding, quorum/wait and bypass
acceptance. The own-account handoff page is built. Production merge/deployment, joined app setup/release review acceptance, real-device
and staged-call checks remain. Other protected actions need their own explicitly chosen scopes
and exact approval subjects before they can be offered.
