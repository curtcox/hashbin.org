---
title: Balance
summary: Your HashBin balance is prepaid money in integer micro-dollars, kept by tally, the ledger HashBin shares with devicebasedauth.org.
links:
  see_also: [hashbin:concept/retention, dba:concept/joined-account]
---
Money is prepaid. You add it at tally, the ledger shared by hashbin.org, devicebasedauth.org,
cronly and subetha, and HashBin charges uploads, extensions, aliases and other actions against it.
Prices are integer [micro-dollars](dba:concept/microdollars) (µ$; one cent is 10,000 µ$), listed by `GET /v1/prices` and on
the [prices](/docs/api/prices.html) page. A refused charge answers HTTP 402 with the amount needed.
How a deposit amount is made up: [deposits](hashbin:guide/deposits).
