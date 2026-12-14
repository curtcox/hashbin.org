# Uploads larger than 90 MB (B6)

A single upload request is capped at 90 MB (L9) because a Worker request body is limited to
100 MB. Larger files, up to 5 GiB (the largest CID `generate256tHash` accepts), go up in parts.

## Decision (owner, 2026-12-14)

Verify on complete. The client sends parts through the Worker into an R2 multipart upload at the
file's final key. When the client completes the upload, the Worker streams the stored object
through a native SHA-512 `DigestStream`, deletes it if it does not match the declared CID, and
charges only after it matches. One extra full read per upload; no hash state between requests.

## Protocol

All routes need `content:write`. The client knows the CID up front (it hashes the file first).

| Route | Does |
|-------|------|
| `POST /api/uploads` `{cid, retention_months, content_type?, max_cost_cents?}` | Opens a session: checks the price and balance, reserves one of the account's 3 upload slots, locks the CID, starts the R2 multipart upload. `201 {cid, upload_id, part_size, part_count, cost_cents, expires_at}` |
| `POST /api/uploads/{cid}/parts/{n}?upload_id=…` | Raw bytes of part `n` (1-based). Every part is `part_size` (50 MiB) except the last. `200 {part_number, etag}` |
| `POST /api/uploads/{cid}/complete` `{upload_id, parts: [{part_number, etag}]}` | Completes, verifies, charges, records. Same body as `POST /api/content` (`201`). |
| `POST /api/uploads/{cid}/abort` `{upload_id}` | Abandons the session and its parts. |

Refusals: `content_exists` (409: extend it instead), `upload_in_progress` (409: someone else holds
this CID), `too_many_uploads` (429), `cid_mismatch` (400: object deleted, session closed),
`insufficient_balance` (402 at complete: the verified object is kept until the session expires, so
the client can deposit and complete again).

## Safety

- **Nothing unverified is ever served.** 256t.us reserves a lease from ContentMetadata before
  reading R2; with no `content` row it answers 404, so a stored-but-unpaid object is unreachable.
- **No one else's bytes can be overwritten.** A session starts only when the CID has no content
  row (live, expired or deleted) and no live session; the lock is in ContentMetadata, keyed by CID.
  Files up to 90 MB can't be sent through `POST /api/content` with a CID above that size, since
  the size is in the CID.
- **Unpaid storage is bounded.** A session lasts 24 hours. ContentMetadata's alarm aborts the
  multipart upload, or deletes a verified but unpaid object, when it expires. Each account holds
  at most 3 live sessions, and opening one needs a balance that covers the upload.
  Worst case per account: 15 GiB for a day, about 0.8¢ of R2 storage.
- **Charges only on a match**, through the same debit, payment record and history as a single
  upload (`recordNewContent` in `src/api/new-content.js`).

## Steps

- [x] Plan and owner decision
- [x] Storage interface: `createMultipartUpload` / `resumeMultipartUpload` in the memory store
- [x] ContentMetadata session lock and expiry alarm; UserProfile upload slots
- [x] API routes, verification, charge; tests
- [x] SDK/CLI helper: `scripts/publish.mjs` sends files over 90 MB in parts
- [x] Docs: API.md, cost-safety.md, `/api/config` `max_multipart_upload_bytes`

## Done when

Done 2026-12-14: verified in local workerd (200 MB in 4 parts, checked in about 2 s, charged once,
bytes match on download; a swapped part gave `cid_mismatch`, no charge, 404 after), and
`scripts/publish.mjs` sent a 100 MB file the same way.


A 200 MB file uploads in parts locally, is charged once, downloads from the local content
Worker with matching bytes, and a part swapped for other bytes is refused and leaves nothing
stored or charged.
