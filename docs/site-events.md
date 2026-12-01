# Shared site event signing

HashBin implements the bounded `site-event+jwt` envelope from devicebasedauth.org's
[site-event specification](https://github.com/curtcox/device-based-auth/blob/main/spec/site-events.md).
`GET /.well-known/jwks.json` publishes public signing keys, with a 60-second cache lifetime.
An unconfigured deployment returns `{"keys":[]}`. No event producer or background delivery
is enabled by this foundation; ordinary user actions incur no additional event fee.

## Key configuration and rotation

The optional Worker secret `SITE_EVENT_KEYS` is a JSON array of at most four entries:
`{ "kid": "hashbin-events-1", "jwk": <P-256 private JWK> }`. Generate independent keys in
operator-controlled secret tooling. Never reuse DBA's issuer key, a credential's device key,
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

## Remaining delivery work

Before enabling any producer: implement explicit DBA account/site/type/topic consent, narrow
short-lived Subetha publish tokens, a bounded prepaid outbox and retry policy, and replay-safe
receivers. Prices and worst-case costs must include signing, queue/storage, token acquisition
and delivery attempts. Normal Subetha publishing fees and monthly caps still apply. No transfer
events are emitted until the shared plan's D19 decision and transfer implementation exist.
