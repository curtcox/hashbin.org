---
title: Provenance statement
summary: A provenance statement, signed by devicebasedauth.org, says which account put content on HashBin, where it came from and how that is known.
links:
  uses: [hashbin:price/provenance]
  see_also: [hashbin:concept/import, hashbin:concept/publish-step, dba:concept/provenance-statement]
---
A publisher can show where content came from: a
[statement devicebasedauth.org signed](dba:concept/provenance-statement) that their
account put content with this SHA-256 on HashBin, its source (a GitHub Actions run, a commit or
release, a Claude artifact, a ChatGPT or Codex result, a OneDrive or Google Drive file at a
version, and others) and how devicebasedauth.org knows that. The content page shows each statement
in a "Where it came from" card. [Imports](hashbin:concept/import) attach one automatically. The
format is devicebasedauth.org's `spec/provenance.md`.
