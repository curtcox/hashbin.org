# Admin System Setup and Usage

## Overview

Admin access, scoped admin keys, the admin API (statistics, alerts, audit log, export, backups, costs) and the moderation runbook. The route table `API_ROUTES` in `src/api-routes.js` is authoritative for which scope each `/api/admin/*` route needs.

## Setup

### 1. Name the admin

Set `ADMIN_USER_ID` to the admin's Clerk user ID (shown as `user_id` by
`GET /api/auth/session` while signed in):

```bash
gh secret set ADMIN_USER_ID --repo curtcox/hashbin.org   # the deploy workflow pushes it to the Worker
```

That account's own sign-in holds every admin scope. Its API keys and app tokens do not.

### 2. Issue admin keys for scripts

Signed in as the admin, open **`/admin/keys.html`** (or `POST /api/admin/keys`) and issue a
key with only the admin scopes the script needs and an expiry of at most 90 days. Scripts
send it as `Authorization: ApiKey hba_…`. Admin keys are stored as hashes, cannot issue
other admin keys, and stop working if `ADMIN_USER_ID` changes.

| Scope | Endpoints |
|---|---|
| `admin:disputes` | `/api/admin/disputes*`, `/api/admin/repeat-infringers`, `/api/admin/actions` |
| `admin:takedown` | `POST /api/admin/content/{cid}/delete` |
| `admin:stats` | `/api/admin/stats*`, `/api/admin/health`, `/api/admin/alerts*`, `/api/admin/audit-log` |
| `admin:costs` | `/api/admin/costs*`, `/api/admin/profitability`, `/api/admin/cost-safety*` |
| `admin:backups` | `/api/admin/backups*` |
| `admin:restore` | `POST /api/admin/restore` |
| `admin:export` | `GET /api/admin/export` |
| `admin:accounts` | `POST /api/admin/accounts/move` (see `todo/clerk_remaining.md` CL13) |

### 3. Admin pages

Signed in as the admin: `/admin/keys.html` (admin keys), `/admin/disputes.html` (dispute
review and takedowns) and `/admin/costs.html` (cost monitor, brake and hosted-run
measurements). Everything else is the API below.

## API Endpoints

Each admin endpoint needs its admin scope (table above): the admin's own session, or an
admin key with that scope. The examples use an admin key in `$ADMIN_KEY`.

### Platform Statistics

#### GET /api/admin/stats

Counters of what has been uploaded, downloaded and earned. Deposits and balances are tally's, and
there are no user counts here.

**Response:**
```json
{
  "timestamp": "2026-12-25T12:00:00.000Z",
  "period": "all_time",
  "content": {
    "uploads_last_hour": 3,
    "avg_uploads_per_hour": 1.5,
    "total_files": 12500,
    "total_size_bytes": 5368709120,
    "inline_content_count": 850,
    "total_downloads": 0
  },
  "financial": {
    "total_revenue_cents": 1500000
  }
}
```

- `total_files` and `total_size_bytes` count every new file ever uploaded, including those since
  expired or deleted.
- `total_downloads` counts downloads this Worker served, which it does only in local development.
  256t.us serves production downloads and does not report them, so it stays 0 there.

#### GET /api/admin/stats/financial

Revenue by type.

**Response:**
```json
{
  "timestamp": "2026-12-25T12:00:00.000Z",
  "summary": {
    "total_revenue_cents": 1500000
  },
  "breakdown_by_type": {
    "upload_payment": { "count": 5200, "total_cents": 1200000 },
    "cid_extension": { "count": 350, "total_cents": 150000 },
    "rate_limit_purchase": { "count": 40, "total_cents": 50000 },
    "funded_downloads": { "total_cents": 40000 },
    "aliases": { "total_cents": 60000 },
    "action_fees": { "total_cents": 800 }
  }
}
```

`action_fees` are the small per-action fees: Publish steps, imports, living documents, provenance,
dispute messages, summaries and site events. They cost a few µ$ each, so an account's fees are
reported together once they reach a cent, in the month they reach it.

Extensions, bandwidth purchases (`rate_limit_purchase`) and `action_fees` are counted from
2026-12-25; earlier ones are not in any total.

#### GET /api/admin/stats/content

The `content` counters above, without the hourly upload rates.

### Health Monitoring

#### GET /api/admin/health

Extended health check with response time metrics.

**Response:**
```json
{
  "status": "healthy",
  "timestamp": "2026-01-21T12:00:00Z",
  "services": {
    "worker": "operational",
    "durable_objects": "operational",
    "r2": "operational",
    "clerk": "configured",
    "tally": "configured"
  },
  "response_times": {
    "worker_ms": 1,
    "durable_objects_ms": 15,
    "r2_ms": 8,
    "total_ms": 24
  }
}
```

### Alerts

#### GET /api/admin/alerts

List system alerts with optional filtering.

**Query Parameters:**
- `severity` - Filter by severity (critical, warning)
- `status` - Filter by status (active, acknowledged, resolved)
- `limit` - Max results to return (default: 100)

**Response:**
```json
{
  "alerts": [
    {
      "id": "alert_abc123",
      "type": "dispute_created",
      "severity": "critical",
      "title": "New Stripe Dispute Received",
      "message": "Dispute for payment pi_xyz789 - Amount: $10.00",
      "metadata": {
        "dispute_id": "dp_xyz",
        "payment_intent_id": "pi_xyz789",
        "amount_cents": 1000
      },
      "created_at": "2026-01-21T10:00:00Z",
      "acknowledged_at": null,
      "resolved_at": null
    }
  ],
  "count": 1
}
```

#### POST /api/admin/alerts/:id/acknowledge

Acknowledge an alert.

**Request Body:**
```json
{
  "acknowledged_by": "admin"
}
```

### Audit Log

#### GET /api/admin/audit-log

View audit log entries with filtering.

**Query Parameters:**
- `actor_type` - Filter by actor type (admin, system, user)
- `actor_id` - Filter by specific actor
- `action` - Filter by action type
- `resource_type` - Filter by resource type
- `start_date` - ISO 8601 date for range start
- `end_date` - ISO 8601 date for range end
- `limit` - Results per page (default: 100)
- `offset` - Offset for pagination (default: 0)

**Response:**
```json
{
  "entries": [
    {
      "id": "audit_abc123",
      "timestamp": "2026-01-21T10:00:00Z",
      "actor_type": "admin",
      "actor_id": "admin",
      "action": "view_stats",
      "resource_type": "platform_stats",
      "resource_id": "global",
      "metadata": {},
      "ip_address": null
    }
  ],
  "total": 50,
  "limit": 100,
  "offset": 0,
  "has_more": false
}
```

### Data Export

#### GET /api/admin/export

Export the audit log in CSV format.

**Query Parameters:**
- `type` - Export type (required): `audit`
- `limit` - Max records to export (default: 1000)
- `offset` - Offset for pagination (default: 0)

**Response:**
CSV file download with appropriate headers.

**Rate limit:** one export per minute (HTTP 429 otherwise).

## Alert Notifications

New alerts (stale or failed backups, repeat infringers, unusual upload rates) are pushed
to `ALERT_WEBHOOK_URL` when that secret is set (GitHub secret of the same name; CI publishes
it). The JSON body has `text` (Slack), `content` (Discord), and the full `alert`, so a Slack or
Discord incoming-webhook URL works as is; a SubEtha topic URL gets a readable message instead, and any other endpoint the same JSON. Duplicate
alerts of the same type within an hour aren't re-sent.

```bash
# Send a test notification
curl -X POST -H "Authorization: ApiKey $ADMIN_KEY" https://hashbin.org/api/admin/alerts/test
```

## Backups

Snapshot status, on-demand runs, and restores: see [backup-and-restore.md](backup-and-restore.md).

## Content Moderation (Disputes and Takedowns)

The easiest way is the moderation page, **`/admin/disputes.html`**: signed in as the admin (or
with the legacy token, kept only in that tab's session storage), review open disputes with reporter contact details, mark
them under review, deny them (content restored), or uphold them (content taken down). The
repeat-infringer list is on the same page. Everything below is the equivalent API.

**Moderation triage.** With the `DBA_MODERATION_KEY` secret (a devicebasedauth.org API key of
HashBin's own DBA account, scope `models:invoke`), each new dispute of text content is screened
after the dispute is filed with OpenAI's free moderation through DBA's
`POST /api/v1/openai/moderations` (10 µ$ from that account's balance; up to the first 96 KiB). The
verdict is kept on the dispute as `triage` (`screened`, `flagged`, `refused` categories, or the
`reason` it could not be screened), shown only to admins: flagged disputes sort right after
intimate-image reports, and a `sexual/minors` flag raises a critical `dispute_triage` alert.

**Automatic decisions (B2).** Content disputes are then decided by HashBin's rules and, failing
those, a Claude model through DBA; uploader and reporter can appeal once to the next tier, and
what automation may not decide (copyright or intimate-image denials, content worth $50 or more,
images) comes to you as a `dispute_escalated` alert. The admin page shows each dispute's tier
and decisions; your decision is final and you can override an automatic one at any time. See
[dispute-decisions.md](dispute-decisions.md); `DISPUTE_AUTOMATION=off` turns it off. Images, other binary
content and alias disputes are not screened. It needs DBA's operator payer, which is off until
DBA's own OpenAI organization is registered (DBA answers 409 `payer_not_available` until then,
recorded as the reason).

The dispute endpoints need `admin:disputes` (takedowns `admin:takedown`): the admin's session
or an admin key with that scope.

```bash
# List open disputes, including reporter contact info
curl -H "Authorization: ApiKey $ADMIN_KEY" https://hashbin.org/api/admin/disputes

# Mark a dispute under review (content stays blocked with HTTP 451 on 256t.us)
curl -X PATCH -H "Authorization: ApiKey $ADMIN_KEY" -H "Content-Type: application/json" \
  -d '{"status":"under_review"}' https://hashbin.org/api/admin/disputes/{cid}

# Deny a dispute (content becomes available again)
curl -X PATCH -H "Authorization: ApiKey $ADMIN_KEY" -H "Content-Type: application/json" \
  -d '{"status":"closed_denied","resolution_reason":"Not infringing"}' \
  https://hashbin.org/api/admin/disputes/{cid}

# Uphold a dispute: same as taking the content down (below), with your reason on the dispute
curl -X PATCH -H "Authorization: ApiKey $ADMIN_KEY" -H "Content-Type: application/json" \
  -d '{"status":"closed_deleted","resolution_reason":"Infringes the reporter'"'"'s registered work"}' \
  https://hashbin.org/api/admin/disputes/{cid}

# Take content down (closes any open dispute, writes a public deletion record)
curl -X POST -H "Authorization: ApiKey $ADMIN_KEY" -H "Content-Type: application/json" \
  -d '{"reason":"DMCA notice upheld"}' https://hashbin.org/api/admin/content/{cid}/delete

# Review the moderation log
curl -H "Authorization: ApiKey $ADMIN_KEY" https://hashbin.org/api/admin/actions

# Accounts with repeated upheld copyright removals (defaults: 3 in 365 days)
curl -H "Authorization: ApiKey $ADMIN_KEY" "https://hashbin.org/api/admin/repeat-infringers?min=3&days=365"
```

Copyright disputes never expire: the content stays blocked until you deny or uphold. When the
designated agent receives a valid counter-notice (DMCA §3), forward it to the reporter and record
it; the nightly job restores the content 12 weekdays after receipt (`closed_restored`) unless you
record a reported court action first. Both buttons are on `/admin/disputes.html`, or:

```bash
# Counter-notice received (received_at defaults to now)
curl -X PATCH -H "Authorization: ApiKey $ADMIN_KEY" -H "Content-Type: application/json" \
  -d '{"action":"counter_notice","received_at":"2026-10-23T12:00:00Z"}' \
  https://hashbin.org/api/admin/disputes/{cid}

# The reporter says they filed a court action: cancel the scheduled restore
curl -X PATCH -H "Authorization: ApiKey $ADMIN_KEY" -H "Content-Type: application/json" \
  -d '{"action":"court_action"}' https://hashbin.org/api/admin/disputes/{cid}
```

Upholding deletes the content for good, so a later counter-notice can't restore it.

Removing content while a **copyright** dispute is open records a strike against the uploader.
The nightly cron raises a `repeat_infringer` alert when any account reaches the threshold; close
those accounts per the DMCA policy (`frontend/dmca.html` §5).

### Intimate image reports (TAKE IT DOWN Act)

Reports with reason `ncii` (intimate image shared without consent) follow the process published
at `/take-it-down.html`. They differ from other disputes:

- **Deadline.** Each has a `removal_due_at` 48 hours after filing and never expires. Content is
  blocked (451) from the moment of the report, and stays blocked until you decide.
- **Alerts.** Filing raises a critical `ncii_report` alert. The hourly cron raises a critical
  `ncii_deadline` alert while any report is within 24 hours of its deadline or past it. Both name
  only the CID, so `ALERT_WEBHOOK_URL` needs to be set for them to reach you.
- **Deciding.** `/admin/disputes.html` lists these first, earliest deadline first, with the
  reporter's signature and whether they act for the person shown. Uphold (`closed_deleted`) a
  valid request: the law requires removal and doesn't ask you to decide whether consent was
  given. Deny only an invalid request, such as content that isn't an intimate image;
  denying makes the content public again. Never repeat the report's details in the public
  resolution reason.
- **Copies.** Identical files share a CID, so upholding removes every identical copy, and the
  same bytes can't be uploaded again (410). Edited or re-encoded copies have their own CIDs and
  need their own reports.
- **Privacy.** The public dispute API omits the explanation, links, statement and contact for
  these reports; only `GET /api/admin/disputes` returns them.
- **Other disputes.** An intimate image report replaces another open dispute on the same CID
  (that one closes as `closed_superseded`) and skips the 30-day re-report cooldown.
- **Minors.** An image of anyone under 18 is CSAM: uphold it and report it to NCMEC
  (`docs/legal-review.md` item 7).

## Usage Examples

### Using curl

```bash
# Set your admin token
ADMIN_KEY="hba_..."   # an admin key with the scopes you need

# Get platform statistics
curl -H "Authorization: ApiKey $ADMIN_KEY" \
  https://hashbin.org/api/admin/stats

# Get financial details
curl -H "Authorization: ApiKey $ADMIN_KEY" \
  https://hashbin.org/api/admin/stats/financial

# List active critical alerts
curl -H "Authorization: ApiKey $ADMIN_KEY" \
  "https://hashbin.org/api/admin/alerts?severity=critical&status=active"

# Acknowledge an alert
curl -X POST \
  -H "Authorization: ApiKey $ADMIN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"acknowledged_by":"admin"}' \
  https://hashbin.org/api/admin/alerts/alert_abc123/acknowledge

# View recent audit log
curl -H "Authorization: ApiKey $ADMIN_KEY" \
  "https://hashbin.org/api/admin/audit-log?limit=50"

# Export audit log as CSV
curl -H "Authorization: ApiKey $ADMIN_KEY" \
  "https://hashbin.org/api/admin/export?type=audit" \
  > audit-export.csv
```

### Using JavaScript

```javascript
const ADMIN_KEY = 'hba_...'; // an admin key with admin:stats

async function getStats() {
  const response = await fetch('https://hashbin.org/api/admin/stats', {
    headers: {
      Authorization: `ApiKey ${ADMIN_KEY}`
    }
  });
  return await response.json();
}

async function listAlerts() {
  const response = await fetch(
    'https://hashbin.org/api/admin/alerts?status=active',
    {
      headers: {
        Authorization: `ApiKey ${ADMIN_KEY}`
      }
    }
  );
  return await response.json();
}
```

## Security Considerations

1. **Least privilege**: Give each script an admin key with only the scopes it needs and a short
   expiry. Revoke it at `/admin/keys.html` when it is no longer needed or may be exposed.

2. **No shared secret**: Admin access is the `ADMIN_USER_ID` sign-in or an admin key.

3. **Access Logging**: All admin actions are automatically logged in the audit log.

4. **HTTPS Only**: Admin endpoints should only be accessed over HTTPS in production.

5. **Single Admin**: The system supports exactly one administrator, `ADMIN_USER_ID`. Changing it
   invalidates every admin key.

## Testing

Run the admin endpoint tests:

```bash
# Local testing (requires local dev server running)
ADMIN_KEY="hba_..." \
  BASE_URL="http://localhost:8787" \
  bash scripts/test-admin-endpoints.sh
```

## Troubleshooting

### 401 Unauthorized

- Send the admin key as `Authorization: ApiKey hba_...`, and check it is unexpired and unrevoked
  at `/admin/keys.html` and holds the endpoint's scope
- Check that `ADMIN_USER_ID` is set (`wrangler secret list`); admin keys stop working if it changes

### Empty statistics

Statistics count from zero when the PlatformStats object is first used, and only what is recorded
after that. A failed recording is logged (`Failed to record …`) and never fails the request.

### Alerts not appearing

Alerts come from `/health` failures, the scheduled anomaly, backup, repeat-infringer, NCII
deadline and cost checks, and new disputes. If none appear, check `wrangler tail` for alert
creation errors, and test webhook delivery with `POST /api/admin/alerts/test`.
