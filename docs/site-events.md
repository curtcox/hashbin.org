# Shared site event signing

HashBin implements the bounded `site-event+jwt` envelope from devicebasedauth.org's
[site-event specification](https://github.com/curtcox/device-based-auth/blob/main/spec/site-events.md).
`GET /.well-known/jwks.json` publishes public signing keys, with a 60-second cache lifetime.
An unconfigured deployment returns `{"keys":[]}`. No event producer or background delivery
runs without the configuration below, and only owners who turn site events on pay the event fee.

## Key configuration and rotation

The optional Worker secret `SITE_EVENT_KEYS` is a JSON array of at most four entries:
`{ "kid": "hashbin-events-1", "jwk": <P-256 private JWK> }`. Generate independent keys in
operator-controlled secret tooling, for example straight into the GitHub secret, so the private
key never reaches disk or a terminal:

```bash
node scripts/generate-site-event-keys.mjs | gh secret set SITE_EVENT_KEYS --repo curtcox/hashbin.org
```

That makes a new keyring with one key. Neither GitHub nor Cloudflare gives a secret back, so a
rotation as described below (old key kept as retired) needs a copy you saved elsewhere; running
the command again instead replaces the key, and events signed with the old one stop verifying. Never reuse DBA's issuer key, a credential's device key,
or another site's key. Never put the private JWK in this repository or log it. The deployment
workflow uploads the GitHub secret of the same name when provided. Omitting that GitHub secret
preserves an already-installed Worker secret; it does not disable or delete it.

The first entry with neither `retired:true` nor `withdrawn:true` signs new events. Keys import
as non-extractable signing CryptoKeys. Published JWKS includes only kty/crv/x/y, kid, alg and use.
A retired entry remains in JWKS so existing signatures verify; its private `d` may be removed.
A withdrawn entry is excluded from JWKS and cannot sign. Duplicate ids, malformed fields and
oversized configurations fail closed with a generic 503 on the metadata route.

For a routine rotation, append a newly generated active key and mark the old entry retired.
Keep the retired public entry through the bounded delivery and verifier cache horizon. Event
retries must retain their event id and sign with the current key/time. A compromised key must
be marked withdrawn promptly; receivers must apply the configured JWKS cache/reload policy.
To turn signing off, install an empty array or retire every key. Public-key readiness alone
never grants permission to publish to a user's topic.

## Producing content.published

With both `SITE_EVENT_KEYS` and `DBA_EVENTS_KEY` (a devicebasedauth.org API key of the hashbin.org
audience owner with scope `events:issue`), HashBin produces `content.published`:

1. devicebasedauth.org posts a signed `events.consent` to `/api/dba/events` when the owner turns
   site events on, changes or stops them. HashBin stores the newest version in the profile of the
   user linked to that DBA account; anything else is ignored.
2. When an upload is recorded in the user's history and the owner consented, HashBin charges
   the event's generated price (SKU `site_event` in `GET /v1/prices`, a fraction of a cent that
   covers the worst case at the margin floor) with an idempotent balance receipt keyed by the event id, and stages one event (at most
   50 pending). The upload itself never fails because of an event.
3. The profile alarm records the fee in balance history (`site_event`), asks devicebasedauth.org
   for a 5-minute publish token, signs the event then and posts it to the owner's subetha topic
   (paid there at subetha's message price). One retry a minute later; a 4xx from subetha is
   final. A DBA refusal clears the stored consent until DBA's next notice.

Event data is `{ cid, size_bytes, charged_microdollars }`. Tokens and events are never logged.
`GET /api/auth/dba/link` shows the consented types as `site_events`. In local development
(`ENVIRONMENT = "local"`) a loopback `LOCAL_SUBETHA_ORIGIN` replaces `https://subetha.us`, for
devicebasedauth.org's four-Worker joined stack (`npm run dev:joined` there).

## Account and expiry events

The same consent, generated fee (SKU `site_event`),
outbox and delivery produce:

| Type | When | Data |
|------|------|------|
| `balance.deposited` | A Stripe (or local) deposit is credited; refunds and rollbacks carry no `deposit_id` and send nothing | `amount_microdollars`, `balance_microdollars` |
| `balance.low` | A debit takes the balance from $1 or more to below $1 (event fees never send another) | `balance_microdollars`, `threshold_microdollars` |
| `account.link_removed` | Unlinking, or linking a different DBA account; sent to the account being left | `{}` |
| `alias.expiring` | A global or personal alias that is not renewing (or whose renewal is failing) is within 7 days of `paid_through`; once per paid period | `alias`, `personal`, `paid_through` |
| `content.expiring` | 7 days before an upload's retention ends, for uploads recorded while this type is consented (at most 1,000 reminders per account); extensions reschedule, deletions drop | `cid`, `expires_at` |

HashBin has no account freeze, so it never sends `account.frozen`. After an account event is
published, HashBin posts it to devicebasedauth.org's `POST /api/v1/joined/event-receipt` (DBA
charges the operator 10 µ$, counted in the event's cost), so the joined view refreshes its cached summary;
receipts are best effort and never retried.

## Not produced

No transfer events are emitted until the shared plan's D19 decision and transfer implementation
exist. The cross-site acceptance runs in devicebasedauth.org's four-Worker joined stack
(`done/site_events.md`).
