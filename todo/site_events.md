# Shared site events (B4; DBA B11 J7)

Status: signing keys, consent, prepaid outbox, publish tokens and every producer are built
(`docs/site-events.md`). Only the cross-site acceptance is left. Bulk operations shipped as
`POST /api/bulk` (`docs/bulk-operations.md`).

## Built

- Optional independent HashBin P-256 keyring, public `/.well-known/jwks.json`, retired versus
  withdrawn keys and fixed-issuer event signing with a fresh timestamp and bounded payload.
  All 47 frozen site-event vectors run against the vendored DBA verifier.
- Consent: DBA's signed `events.consent` notice at `/api/dba/events`, stored per linked profile;
  a DBA refusal clears it. Unlinking sends `account.link_removed` to the account being left.
- Prepaid outbox in the user profile (at most 50 pending, one retry a minute later), the
  generated `site_event` SKU charged with an idempotent receipt keyed by event id, and
  5-minute DBA publish tokens fetched with `DBA_EVENTS_KEY` (`events:issue`).
- Producers: `content.published`, `content.expiring`, `alias.expiring`, `balance.deposited`,
  `balance.low` and `account.link_removed`, from committed state, with µ$ amounts.

## Remaining

1. Real four-Worker acceptance (HashBin, DBA, subetha, tally): authorized delivery, denied
   topic/type/account, duplicate, expiry, key rotation, removed consent and bounded outages.
   Coordinate Cronly trigger presets and DBA joined-cache invalidation with the upstream plan.

Transfer completion is reserved pending D19 and an implemented transfer ledger. Move this plan to
done when the acceptance passes.
