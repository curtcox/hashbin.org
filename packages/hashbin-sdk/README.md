# hashbin-sdk

The [HashBin](https://hashbin.org) browser SDK on npm. Each npm version is byte-for-byte the
immutable release served at `https://hashbin.org/sdk/vX.Y.Z/`; `integrity.json` holds the same
SHA-384 (for SRI) and SHA-256 values as that release, so you can check one against the other.

```sh
npm install hashbin-sdk
```

```js
import { computeCID, verifyCID, retrieve, publish, createSandbox } from 'hashbin-sdk';

const cid = await computeCID('hello');           // works in browsers and Node 20+
const bytes = await retrieve(cid);               // verified against the CID before it is returned
```

`publish()`, `createSandbox()` and the sign-in flows need a browser. `hashbin-sdk/cache` is the
verified Cache Storage helper for service workers; it is a classic script, so bundle or copy it
and load it with `importScripts`.

Documentation: https://hashbin.org/docs/sdk. Source and releases:
https://github.com/curtcox/hashbin.org (`frontend/sdk/`).
