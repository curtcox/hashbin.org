# Money: tally

Since 2026-12-09 HashBin keeps no balances and takes no card payments. Users' money is kept by
**tally** (`../tally`, `https://tally.devicebasedauth.org`), the double-entry ledger shared with
devicebasedauth.org, cronly.org and subetha.us. tally is the only component that talks to Stripe.

## How hashbin uses it

- **Who pays:** the user's linked devicebasedauth.org account is their tally account (tally
  decision T10). A profile with no link cannot pay; charges answer `402 dba_link_required`.
- **Charges:** `src/durable-objects/tally.js` meters each charge against a lease tally grants on
  the user's hashbin allowance (`hold:<acct>:hashbin`), in the user's UserProfile, and settles in
  batches from the profile's alarm. Hashbin counts cents; the meter takes micro-dollars (× 10,000).
- **Money given back:** an undone charge that is not settled yet returns to the allowance locally.
  Anything settled already (a returned alias offer) comes back by tally's service credit, from
  `revenue:hashbin` to the user's tally balance. An alias sale's proceeds are a service credit too,
  but into the hashbin allowance as spend-only: they can be spent here and never paid out, as the
  terms say. Alias purchases settle at once so the seller's proceeds are in hashbin's revenue.
- **Deposits and donations:** `POST /api/balance/deposit` and `POST /api/donate/cid/{cid}` answer
  `410 deposits_moved` with tally's top-up URL. Anonymous card donations ended (tally T11).
- **Without tally:** with no `TALLY_KEY` or no way to reach tally, paid actions fail closed with
  `503 ledger_unavailable`, and `/health` reports `checks.tally` down.

The tally client is vendored unmodified in `src/vendor/tally/`. Refresh it from `../tally`:

```bash
npm run client:sync -- ../hashbin.org/src/vendor/tally
```

## Owner setup

1. **Register hashbin in tally** (tally's `POST /v1/admin/services`, see tally's
   `docs/ADDING_A_SERVICE.md`), with weekly settlement (`settle_max_age_ms` 604800000) and 30-day
   leases (`lease_ttl_ms` 2592000000), as for devicebasedauth.org. Registration returns the
   service key, `tly_hashbin_…`.
2. **Store the key** as the GitHub secret `HASHBIN_TALLY_KEY`. The deploy workflow's preflight
   (`scripts/check-deployment-secrets.mjs`) refuses to deploy without it and pushes it to the
   Worker as `TALLY_KEY`. `TALLY_ORIGIN` is set in `wrangler.toml`.
3. **Opening balances:** balances kept here before the move stay in each profile as
   `balance_cents` and are shown as `pre_tally_balance_cents` on the internal `/balance`. Post them
   to tally as opening entries (`POST /v1/admin/opening`); only the owner's balance is real.
4. **Retire Stripe:** delete the GitHub secrets `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`,
   the Worker secrets of the same names, and the live webhook endpoint for
   `https://hashbin.org/api/payments/webhook`.

## Local development

Run a local tally (`npm run dev:local` in `../tally`, port 8790). `wrangler.local.toml` points
`TALLY_ORIGIN` at it. Unlinked local users pay from `local_<user_id>`; new local users start with
$10.00 there, and `POST /api/balance/dev-deposit` adds more (see
[local-development.md](local-development.md)).

## Tests

Unit tests run against `test-utils/fake-tally.js`, an in-memory tally with the service routes
hashbin calls (leases, settlements, account views, credits) and tally's LocalDev routes.
