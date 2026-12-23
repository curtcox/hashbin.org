# Problem reports

Pages with the site header, and `/publish`, can let people report a problem to HashBin's operator, signed in or
not. The report goes through [SubEtha](https://subetha.us/docs/problem-reports), encrypted in the browser to
the operator's key. Nothing is requested from SubEtha until the person has seen the whole report and pressed
"Send report". It is **off until the operator sets a topic**: no button, no offer.

## Turning it on

```bash
subetha reports init @you/hashbin-reports
```

Put the JSON line it prints in the GitHub repository variable `HASHBIN_PROBLEM_REPORTS`, and deploy. It
reaches the Worker as the variable `PROBLEM_REPORTS`:

```json
{ "topic": "@you/hashbin-reports", "key": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" }, "days": 30 }
```

`src/problem-reports.js` accepts exactly these fields. Anything else, a private key's `d` included, leaves reports
off, and `GET /api/config` then says `"problem_reports": null`. Pages cache that answer for five minutes.
Never put the topic in `wrangler.toml`: a fork would copy it and send its users' reports to you.

## What a report holds

| Kept | Never kept, unless the person writes it in the note |
|------|------|
| The deployed commit, the kind of page, browser, language, screen size | Query strings, fragments, cookies, headers, request and response bodies |
| Named steps: sign-in, upload (and how many files), stop upload, document received, review price, approve save | File names, content, previews, CIDs (a short file's CID is its content), alias names |
| Each request to this site: method, the API's own words of its path, status, error code, Cloudflare's request id | Amounts, balances, prices, payment and account ids |
| Each error's type, and where in the scripts it happened. Only the browser's own errors keep a message, without numbers or quotations | Tokens, one-time codes, API keys |

A report is offered after an uncaught error, an answer of 500 or above, no answer, or a failed sign-in. Refusals that
say what to do, such as too little credit, bring no offer. `/oauth/authorize` is drawn by the Worker and has no
button. If `/api/config` can't be read, the page doesn't know where reports go and shows no button.

Tell people about changes to this in [the privacy policy](../frontend/privacy.html).
