---
title: Content id (256t hash)
summary: Content is addressed by a 256t hash of its bytes, so the same bytes always have the same id and anyone can check them.
links:
  see_also: [hashbin:concept/retention, hashbin:concept/alias]
---
HashBin names every upload by a **256t** content id (CID): a hash of the content itself
(SHA-512, encoded in Base64URL). It is:

- **Deterministic**: the same bytes always produce the same id, so re-uploading content that is
  already there extends it instead of storing a copy.
- **Verifiable**: anyone who downloads the bytes can recompute the id; the browser SDK does.
- **URL-safe**: `https://256t.us/{cid}` serves it.

Files of 64 bytes or less are stored inside the id itself and are free. Content is immutable:
nothing changes the bytes behind an id. To give content a name you can repoint, use an
[alias](hashbin:concept/alias). Downloads come from 256t.us, a separate origin from hashbin.org
([guide](hashbin:guide/content-security)).
