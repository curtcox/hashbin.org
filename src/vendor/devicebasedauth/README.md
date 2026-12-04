# Vendored `@devicebasedauth/verify`

Verifies devicebasedauth.org ("DBA") device credentials, DPoP proofs, access tokens and
status lists, and runs the OIDC client used for account linking. HashBin uses it in
`src/auth/dba.js` and `src/auth/dba-auth.js` (device credentials, access tokens, and connector
tokens on `/mcp`); see `todo/dba_integration.md`.

- **Source:** `packages/verify/src/*.js` (without the `*.test.js` files) in
  [devicebasedauth.org](https://github.com/curtcox/device-based-auth)
- **Commit:** `0c838065c9adae4947eb49fbfd81fc0d61f231c2` (package version 0.1.0). `grants.js` alone is refreshed unchanged from
  `6311930426207fc7e5795ef553cba9600b4b7faf` for per-grant minimum waits. `verifier.js` is copied unchanged from `ce3d7ec523c1c651fc92f53372adfb691cff5cda` for service-circle binding and enforcement. Other files retain their original source, including newer provenance fields.
- **License:** MIT

**Do not edit these files here.** There is one credential evaluator, shared by DBA, its SDK
and every site that accepts DBA credentials, and it must pass DBA's conformance vectors. Fix
bugs upstream, then refresh by copying the files again and updating the commit above:

```sh
for file in ../device-based-auth/packages/verify/src/*.js; do
  case "$file" in *.test.js) continue;; esac
  cp "$file" src/vendor/devicebasedauth/
done
git -C ../device-based-auth rev-parse HEAD   # record it above
```

`issuer.js` imports HashBin's independently configured site-event signing key and signs fake
credentials in tests. HashBin never holds devicebasedauth.org's operational issuer private key.
The shared site-event envelope is specified in DBA's `spec/site-events.md`.
