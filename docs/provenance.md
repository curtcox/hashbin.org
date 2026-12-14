# Provenance

A publisher can show where content came from: a statement
[devicebasedauth.org](https://devicebasedauth.org) signed that their devicebasedauth.org account put
content with this SHA-256 on HashBin, its source (a GitHub Actions run, a commit or release, a
Claude artifact, a ChatGPT or Codex result, a OneDrive or Google Drive file at a version, …) and
how devicebasedauth.org knows that. The format is devicebasedauth.org's
[spec/provenance.md](https://github.com/curtcox/device-based-auth/blob/main/spec/provenance.md).

The content page shows each statement in a "Where it came from" card, beside the
[publish steps](publish-steps.md)' notes:

| `asserted_by` | Shown as |
|---------------|----------|
| `workload` | "proved by a workload credential devicebasedauth.org verified" (for example the GitHub Actions run that built it) |
| `proxy` | "fetched by devicebasedauth.org" |
| `publisher` | "as the publisher says (not verified)": devicebasedauth.org checked only the format. Claude, ChatGPT, Codex and Gemini sources are always this. |

## Attaching a statement

1. Get a statement from devicebasedauth.org: `POST https://devicebasedauth.org/api/v1/provenance`
   with `{ "site": "hashbin.org", "content": { "sha256": "<hex>" }, "source": { … } }` and a
   credential holding `provenance:sign`. A GitHub Actions workload credential leaves `source` out
   and gets a `github.actions` statement from the run it proves.
2. `POST /api/content/<cid>/provenance` with `{ "statement": "<the compact JWS>" }`. Only the
   content's publisher can attach one (apps need `content:write`), and the HashBin account must be
   linked to the devicebasedauth.org account the statement names.

HashBin checks the signature against devicebasedauth.org's keys, that the statement is for
`hashbin.org`, that its SHA-256 is the stored bytes' SHA-256, and that its `sub` is the linked
devicebasedauth.org account. It charges its generated price (SKU `provenance` in
`GET /v1/prices`) for a new statement; sending the same statement
again is free. Statements do not expire, and HashBin verifies each one once and keeps the result
(devicebasedauth.org's keys rotate). Each content keeps its publisher's newest 8 statements.

Refusals: `invalid_statement`, `content_not_found` (404), `not_publisher` and `wrong_publisher`
(403), `dba_not_linked` (409), `provenance_wrong_content` (409), and `provenance_<code>` (400) for
the verifier's other codes (`invalid_format`, `wrong_type`, `unknown_kid`, `invalid_signature`,
`wrong_issuer`, `invalid_claims`, `wrong_audience`).

`DELETE /api/content/<cid>/provenance/<jti>` removes one (the publisher).

## Reading

`GET /api/content/<cid>/provenance` (public) returns `{ cid, issuer, statements }`; each has
`jti`, `kind`, `asserted_by`, `source` (the kind's members), `source_verified`, `made_with`,
`publisher` (the devicebasedauth.org account), `signed_at`, `verified_at`, `content` and the
`statement` itself, so anyone can check it again with `@devicebasedauth/verify`'s
`verifyProvenance` while the signing key is still published.
