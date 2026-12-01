# Shared site events (B4; DBA B11 J7)

Status: signing and public-key foundation built; no production producer enabled.

## Built

- Optional independent HashBin P-256 keyring, public `/.well-known/jwks.json`, retired versus
  withdrawn keys and fixed-issuer event signing with a fresh timestamp and bounded payload.
- Updated unchanged DBA verifier sources pinned in `src/vendor/devicebasedauth/README.md`.
  All 47 frozen site-event vectors run against the vendored verifier alongside local key tests.
- Discovery advertises the JWKS endpoint. Deployment can upload the optional signing secret.
  Missing configuration publishes no keys and never generates one during a request.
- Operator configuration/rotation: `docs/site-events.md`.

## Remaining

1. Add explicit per-account DBA consent for site/event types and one Subetha topic, including
   revocation/unlink behavior. A user's local HashBin id is never the envelope's DBA account id.
2. Add a bounded prepaid outbox and retry horizon. Reserve maximum work before facts trigger
   external delivery; retries retain stable event ids. Audit price floors and storage counts.
3. Obtain narrow short-lived Subetha publish tokens using the producing site's authenticated
   service identity; never store user device keys or receive a broadly scoped bearer token.
4. Produce balance low/deposited, freeze/unlink, content published/expiring and alias expiring
   facts from committed state. Rollback must not emit a fact. No content, job output or secrets
   belong in event data. Convert integer cents to integer `*_microdollars` in event data.
5. Add real four-Worker acceptance: authorized delivery, denied topic/type/account, duplicate,
   expiry, rotation, removed consent and bounded outages. Coordinate Cronly trigger presets and
   DBA joined-cache invalidation with the upstream plan.

Transfer completion is reserved pending D19 and an implemented transfer ledger. Bulk APIs are
tracked separately in `todo/user_stories.md`. Move this plan to done only when producers,
prepaid delivery and acceptance are complete; do not mark B4 complete for key setup alone.
