# Dispute decisions, appeals and messages

Task B2 (design: [done/content_dispute_resolution.md](../done/content_dispute_resolution.md)).
The owner approved automatic decisions on 2026-12-14. Code: `src/services/dispute-tiers.js`
(tiers and the hourly job), `src/services/dispute-review.js` (the model call),
`src/durable-objects/dispute-decisions.js` (state changes), `src/api/dispute-appeals.js`.

## How a content dispute is decided

A new report blocks the content (HTTP 451 on 256t.us) as before. Right after the filing
answer, the moderation screen runs (`dispute-triage.js`) and then the tiers:

| Tier | Who | Decides when |
|------|-----|--------------|
| 1 | HashBin's rules | Moderation flags `sexual/minors` (uphold); the same content had an upheld dispute of the same kind (uphold); a copyright report against a repeat infringer (uphold). Anything else goes to tier 2. |
| 2 | A Claude model through devicebasedauth.org | It answers uphold, deny or escalate with a confidence. Below 0.7 it escalates. |
| 3 | The owner | Alerted (`dispute_escalated`), decides at `/admin/disputes.html`. Final. |

Whatever a tier answers, automation:

- never denies a **copyright** or **intimate-image** report (DMCA and the TAKE IT DOWN Act expect a
  person to): those escalate;
- never sends an intimate-image report to the model;
- sends the owner any content with **$50 or more** in storage payments;
- reads only **text** content (images and other binary content go to the owner);
- calls the model at most `DISPUTE_REVIEW_DAILY_LIMIT` times a day (default 50), then escalates.

Alias reports are not automated: the owner decides them as before.

## What a decision does

- **Uphold** (status `upheld`): the content stays blocked. When the 7-day appeal window closes,
  the hourly job takes it down through the normal deletion flow (public deletion record,
  `closed_deleted`).
- **Deny** (status `denied`): the content is served again at once. When the window closes the
  dispute closes as `closed_denied`.
- **Escalate**: the next tier decides.

Every decision is kept on the dispute (`decisions[]`: tier, rules or model, decision,
confidence, rule or model name, reason, appeal) and in the admin action log as
`dispute_tier_decision` by `dispute-automation`. The public dispute page shows them; for
intimate-image reports appeal reasons are hidden.

The owner can still uphold or deny any dispute at any time from the admin page or API, including
one that is `upheld` or `denied`; that closes it.

## Appeals

Each automatic decision can be appealed once, within its window, to the next tier. The content is
blocked again until that tier decides.

```bash
# The uploader appeals an uphold (signed in as the uploading account)
curl -X POST -H "Authorization: Bearer $SESSION" -H "Content-Type: application/json" \
  -d '{"dispute_id":"disp_…","reason":"This is satire of a public figure."}' \
  https://hashbin.org/api/content/{cid}/disputes/appeal

# The reporter appeals a denial with the appeal_token from the POST /api/disputes answer
curl -X POST -H "Content-Type: application/json" \
  -d '{"cid":"…","dispute_id":"disp_…","appeal_token":"…","reason":"It gives my home address."}' \
  https://hashbin.org/api/disputes/appeal
```

`POST /api/disputes` returns `appeal_token` once; HashBin keeps only its hash. The report form
shows it and links to the dispute page with the token in the URL fragment, where the appeal form
is. Errors: `INVALID_APPEAL_TOKEN` and `NOT_UPLOADER`/`NOT_YOUR_APPEAL` (403),
`ALREADY_APPEALED`, `NOTHING_TO_APPEAL` and `APPEAL_WINDOW_CLOSED` (409). The reporter route
shares the 10-per-hour filing limit.

## Settings

| Setting | Default | Effect |
|---------|---------|--------|
| `DBA_MODERATION_KEY` (secret) | unset | DBA API key with `models:invoke`; without it tier 2 always escalates |
| `DISPUTE_AUTOMATION` | on | `off`: no tier runs; the owner decides everything as before B2 |
| `DISPUTE_REVIEW_MODEL` | `claude-haiku-5-5` | Model named to `POST /api/v1/claude/messages` |
| `DISPUTE_REVIEW_PAYER` | DBA's choice | `balance` (DBA operator-paid), `link` or `linked` |
| `DISPUTE_REVIEW_DAILY_LIMIT` | 50 | Model reviews per UTC day |

A review sends at most 24 000 characters of the content and 4 000 of the evidence, with
`max_tokens` 600, so with Haiku it costs well under a cent. If a review does not finish (the
Worker stops, DBA is down), the hourly job runs it again after 4 hours; an error answer
escalates to the owner.

## Messages

Task B1 (Decision #19). The uploader and the reporter of a content dispute can write to each
other on the dispute page without either seeing the other's address or account. Owner decisions
of 2026-12-14:

- **No email yet.** A reporter's message puts an in-app notice on the uploader's dashboard
  (`GET /api/account/dispute-messages`); the reporter checks the dispute page with their token.
  Email waits for an email provider (task `^B1-email`).
- **Price:** each uploader message costs SKU `dispute_message` (see `GET /v1/prices`; 331 µ$ when
  this was written), charged before it is kept and refunded if it is refused. Reporter messages
  are free, like filing the report.
- **Limits:** 2,000 characters a message, 20 messages per side per dispute. A closed dispute's
  thread can still be read but not added to.
- **None** for intimate-image reports or alias reports.
- **No paid moderation:** the owner reads any thread from `/admin/disputes.html`, and appeals
  already bring a dispute to the owner.

```bash
# Reporter: list (omit text) or send (free)
curl -X POST -H "Content-Type: application/json" \
  -d '{"cid":"…","dispute_id":"disp_…","appeal_token":"…","text":"Please remove my address."}' \
  https://hashbin.org/api/disputes/messages

# Uploader (signed in): list, then send (charged)
curl -H "Authorization: Bearer $SESSION" https://hashbin.org/api/content/{cid}/disputes/{dispute_id}/messages
curl -X POST -H "Authorization: Bearer $SESSION" -H "Content-Type: application/json" \
  -d '{"text":"I removed it in the new version."}' \
  https://hashbin.org/api/content/{cid}/disputes/{dispute_id}/messages

# Owner (admin:disputes): read without marking anything read
curl -H "Authorization: ApiKey $ADMIN_KEY" "https://hashbin.org/api/admin/disputes/{cid}/messages?dispute_id=disp_…"
```

A thread answers `{ dispute_id, cid, status, open, messages: [{ seq, from, text, at }], unread,
remaining: { uploader, reporter }, limits }`; listing marks it read for that side. Errors:
`INVALID_APPEAL_TOKEN`, `NOT_UPLOADER` (403); `MESSAGE_REQUIRED`, `MESSAGE_TOO_LONG` (400);
`MESSAGE_LIMIT_REACHED`, `DISPUTE_CLOSED`, `MESSAGING_UNAVAILABLE` (409); 402 when the
uploader's balance is too low.
