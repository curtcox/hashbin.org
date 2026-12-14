# HashBin protocol specification

- [`protocol.md`](protocol.md): upload, retention, Publish approval and aliases (version 1).
- [`vectors/`](vectors/): conformance tests in format `hashbin-http-v1`, one suite per section.
- [`run-vectors.mjs`](run-vectors.mjs): a runner that knows nothing about HashBin's code. Give it
  an adapter for your server.

Run them against the local stack:

```bash
npm run dev:local
```

```bash
npm run test:conformance
```

CI runs them with the local API tests on every deploy. A behavior change that breaks a vector
needs the spec, the vectors and the code changed together. Content CIDs follow the
[256t specification](https://256t.org), which has its own vectors.
