---
title: Import
summary: An import copies one fixed version of a file from GitHub, OneDrive or SharePoint, or Google Drive into HashBin, with a signed statement of where it came from.
links:
  uses: [hashbin:price/import_run, hashbin:price/import_setup]
  see_also: [hashbin:concept/provenance, hashbin:concept/living-document, dba:concept/provenance-statement]
---
devicebasedauth.org reads one fixed version of the file with the publisher's own grant (a commit,
an `eTag`, a revision; never a moving path) and signs where the bytes came from. HashBin stores
the bytes as an ordinary upload and keeps that [provenance statement](hashbin:concept/provenance)
on the content. HashBin charges for each import plus the usual upload price, and for each setup
step; the vendor account must first be connected on devicebasedauth.org (for GitHub, see its
[GitHub guide](dba:guide/github)).
