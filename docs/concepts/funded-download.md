---
title: Funded download
summary: Downloads use a file's included or purchased allowance first; after that, a requester with an enabled budget pays $3 per million requests.
links:
  uses: [hashbin:price/identified_download, hashbin:price/bandwidth_request, hashbin:price/funded_lease_minimum]
  see_also: [hashbin:concept/retention]
---
Each upload or extension includes 100 lifetime downloads, plus 2,000 per paid GB-month (files
paid for before 25 December 2026 keep the larger allowance they bought). An upload bought with
`include_downloads=false` costs less and leaves out the 100. When a file's allowance runs out, its downloads pause until someone buys bandwidth for it,
at $3 per million requests whatever the file size.

A requester can also pay for their own downloads: with an explicitly enabled account budget (and
key or grant caps where they apply), each GET, HEAD or cache hit on 256t.us after the allowance is
charged at the same rate. Charges are reserved in leases of up to 250 requests for 60 seconds,
each with a small minimum. During a cost safety brake only the included allowance is served.
