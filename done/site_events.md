# Shared site events (B4; DBA B11 J7)

Status: done 2026-12-14. Signing keys, consent, prepaid outbox, publish tokens and every producer
are built (`docs/site-events.md`); bulk operations shipped as `POST /api/bulk`
(`docs/bulk-operations.md`).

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

## Acceptance

devicebasedauth.org's real four-Worker joined stack (`npm run test:joined` there, its commit 8691143,
pinning this repository at d975bfe) runs HashBin with its own keys: a real upload's
`content.published` arrives on the owner's subetha topic, verifies against HashBin's JWKS and not
cronly's, and nothing is sent after the owner withdraws consent. The same run's resilience check
covers expired and misaddressed service tokens, DBA key rotation and sibling outages; unit tests
here cover duplicate staging, the pending bound and the retry. The production
setup (secrets, audience webhooks, one live event) is DBA's J7 production task, owned by the owner.

Transfer completion is reserved pending D19 and an implemented transfer ledger.
