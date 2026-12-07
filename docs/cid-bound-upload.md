# CID-bound raw uploads

`POST /api/content/:cid/upload?retention_months=1&max_cost_cents=1` uploads the exact raw bytes
whose 256t content address is `:cid`. It needs `content:write`, like the existing upload.
Use a raw content type; multipart is refused. The server computes the CID and compares it
before content lookup, balance lookup, storage or debit. Mismatches return HTTP 400
`cid_mismatch`. An invalid CID or multipart request returns `invalid_bound_upload`.

For DBA, this route evaluates `hashbin:content:write` with `resource` equal to the exact CID,
both during credential scope matching and online authorization. A grant with
`resources: [cid]` can reach only that CID's raw upload route. It cannot reach the legacy
`POST /api/content`, another CID, publish steps, provenance or other writing routes. The
DPoP proof also binds the method and URL path. The circle approval request names that CID.
The existing route remains available to its existing callers.

Use one total use and a bounded spend cap when this is a one-file exercise. An authorization
can consume its use before a later body mismatch is found: failed upload bodies are never
charged or stored, but that permission may need replacement. Repeating successful bytes can
still buy a retention extension. This endpoint is not an idempotency ledger. A client with a
lost success must reconcile by reading the CID, without repeating POST.

This binds the uploaded bytes, not every upload parameter or every account authentication
method. Retention, price review and one-use restrictions must still be checked separately.
It does not close account-session, API-key, OAuth, unlink or recovery bypasses or establish
account-wide circle protection. P2PMFA uses this only for its invented public practice bytes.
Production merge/deploy and account-wide binding remain separate work.
