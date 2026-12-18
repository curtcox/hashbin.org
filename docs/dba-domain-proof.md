# Automated DBA domain ownership proof

Publication is reserved for the API deployment’s `DBA_DOMAIN_PROOF_ORIGIN` (`https://hashbin.org` in production). Content uploads and aliases do not publish ownership proofs. Host any proof for other origins in their own deployment.

Set the optional Worker secret `DBA_DOMAIN_PROOF_KEY` to a unique random base64url value of 32–128
characters for this deployment. Use a different secret in each environment. The publishing API
requires it in `X-DBA-Domain-Proof-Key`. Account keys, browser sessions and MCP tokens do not
authorize this operator API.

1. Get the challenge document from DBA's
   [domain proof API](https://github.com/curtcox/device-based-auth/blob/main/spec/domain-proof.md).
2. `PUT /api/dba/domain-proof` with the returned `document` as the JSON body. Save the
   returned `ETag`. `GET /api/dba/domain-proof` checks the active document using the same secret.
3. DBA fetches `GET /.well-known/devicebasedauth.json` from the exact configured origin without
   credentials. The operator can request DBA verification before registering the audience.
4. After registration, `DELETE /api/dba/domain-proof` with `If-Match` set to the saved
   ETag. A stale ETag returns `412 proof_changed` so one run cannot delete another run's proof.
   A repeated cleanup of an absent proof returns 204. Proofs stop being served at expiry.

From the DBA checkout, set `DBA_API_KEY` and `DBA_DOMAIN_PROOF_KEY` in the environment and run
the [publish, verify and remove example](https://github.com/curtcox/device-based-auth/blob/main/docs/samples/domain-proof.mjs).
This verifies publication without registering an audience. Add `--mcp` to use DBA's MCP tools
for challenge issuance and verification.

```sh
node docs/samples/domain-proof.mjs https://hashbin.org/api/dba/domain-proof
```
