# Vendored `@devicebasedauth/verify`

Verifies devicebasedauth.org ("DBA") device credentials, DPoP proofs, access tokens and
status lists, and runs the OIDC client used for account linking. HashBin uses it in
`src/auth/dba.js` and `src/auth/dba-auth.js` (device credentials, access tokens, and connector
tokens on `/mcp`); see `todo/dba_integration.md`.

- **Source:** `packages/verify/src/*.js` (without the `*.test.js` files) in
  [devicebasedauth.org](https://github.com/curtcox/device-based-auth)
- **Commit:** `cf8ba8d8efe62d3a18e832b0f6a0ccbbe80ee883` (package version 0.1.0; device-based-auth `main`
  with B19 service circles and per-grant minimum waits, frame 1.5; adds `dbsc.js` and the
  `digital_credential` gate kind). All files are copied unchanged from this commit.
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
