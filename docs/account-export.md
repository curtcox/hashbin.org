# Account export: `hashbin-account-export/1`

`GET /api/account/export` returns everything HashBin holds for the signed-in account as one JSON
document, without the operator's involvement (PRINCIPLES.md §3.1.1). The account page has a
**Download my data** button that saves the same document as `hashbin-account-export.json`.

Access is `SESSION`: the account's own sign-in or a devicebasedauth.org device session. API keys
and app tokens cannot export.

## Format

```json
{
  "format": "hashbin-account-export/1",
  "exported_at": "2026-12-13T12:00:00.000Z",
  "account": { "id": "user_…", "created_at": "…", "deleted_at": null },
  "profile": { "user_id": "user_…", "upload_count": 0, "api_keys": [], "oauth_grants": [], "…": "…" },
  "records": { "upload:…": {}, "provenance:B0…": [], "imports-config:github": {}, "…": "…" },
  "ledger": { "statement": "tally", "history": "/api/balance/history" },
  "apps": [ { "app_id": "app_…", "app_name": "…", "redirect_uris": [], "safety": {} } ],
  "transactions": { "items": [], "total": 0, "more": null }
}
```

| Field | Contents |
|-------|----------|
| `format` | Always `hashbin-account-export/1`. A change that removes or renames a field gets a new version. |
| `account` | The account ID, when it was created and, for a closed account, when it was deleted. |
| `profile` | The account's whole profile record: upload count, settings, API and admin keys, OAuth grants and refresh-token records, devicebasedauth.org link and credentials, aliases index, download budget and every other field the profile holds. New fields appear here without a format change. |
| `records` | Every other record the account's profile Durable Object stores, keyed by its storage key: the upload history (one `upload:` record per upload), provenance statements, import and living-document settings, Publish steps notes, personal aliases, balance receipts, site-event consent and outbox, and so on. |
| `ledger` | Money lives in tally, the ledger shared with devicebasedauth.org: the balance, deposits and withdrawals are the user's tally statement. `history` is HashBin's own record of what it charged. |
| `apps` | Apps the account registered as a developer, as `GET /api/developers/apps` lists them. |
| `transactions` | The newest 100 of HashBin's transaction records for the account (uploads, extensions, aliases, summaries). When there are more, `more` is the `GET /api/balance/history` URL for the next page (page on with `cursor`). |

## What is withheld

- **Credential secrets.** Any field named `hash`, `secret`, `verifier`, `nonce`, `password`,
  `private_key`, `private_jwk`, `sealed` or `token`, or ending in `_` and one of those (for example
  `key_hash`, `token_hash`, `poll_token`), is replaced by `"[redacted]"`. HashBin stores keys and
  tokens only as hashes, so the export could not return them anyway, and sealed import credentials
  are encrypted for the server. `content_hash` is the CID of your own content and is not redacted.
- **Single-use protocol state:** the pending devicebasedauth.org link state (`dba-oidc-state`),
  spent OAuth codes (`oauth_used_codes`), the inline-upload rate-limit window and internal
  bookkeeping records whose keys start with `__`.

## Not in this export

- **Your content.** Download each `content_hash` in the `upload:` records from `https://256t.us/{cid}`.
- **Per-content records** (download counts, disputes, aliases' public history) belong to the
  content or the alias, not the account; read them from the public content and alias APIs.
- **Your balance and its history** are in tally (see `ledger`).

Implementation: `src/durable-objects/user-profile-export.js` and `src/api/account-export.js`.
