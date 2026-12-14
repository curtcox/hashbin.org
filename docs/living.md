# Living documents

A living document is a page you wrote once that a model rewrites from fresh data on a schedule.
Each run publishes a new content-addressed version and points one of your personal aliases at it,
so the alias always shows the latest version and every earlier version stays where it was.
(devicebasedauth.org STATUS B17 VX12.)

A run:

1. Reads the **data** file, if you named one, through your import source on devicebasedauth.org
   ([imports](imports.md)): a GitHub file at a branch or tag, a OneDrive/SharePoint item, one
   worksheet of an Excel workbook as CSV, a Drive file, or a Google Sheet exported as CSV. The data
   must be text, at most 256 KiB.
2. Sends your **template** (without its front matter) and the data to the model you chose for
   [publish steps](publish-steps.md), through devicebasedauth.org's model broker, on your provider
   link and within that credential's monthly budget. The template and data go as data, never as
   instructions. Only your prompt instructs the model.
3. Uploads the model's document with the template's type (Markdown, HTML or plain text).
4. Points the alias at it. If you consented to `content.published` events on devicebasedauth.org,
   the event for the new upload names the alias (`data.alias`). Anyone subscribed to your subetha
   topic hears about each new version.

## Templates

A template is text content you published, at most 64 KiB. Its front matter holds the prompt:

```markdown
---
prompt: |
  Rewrite the table from the CSV: one row per open incident, newest first.
  Keep the heading and the closing paragraph.
---
# Open incidents

| id | title |
|----|-------|

Updated automatically every morning.
```

You can also send `prompt` when creating the living document. It then replaces the front matter
prompt (at most 4000 characters).

## Routes

Prices are SKUs in `GET /v1/prices` (generated from the cost model, in µ$).

| Route | Access | Price |
|-------|--------|-------|
| `GET /api/living` | session | free |
| `POST /api/living` | account session | `living_setup` |
| `DELETE /api/living/:id` | session | free |
| `POST /api/living/:id/run` | `content:write` | `living_run`, plus `import_run` with data, plus the usual upload price |

`POST /api/living` takes:

```json
{ "alias": "incidents", "template_cid": "<cid>", "prompt": "optional",
  "data": { "vendor": "github", "source": { "repository_id": "101", "path": "ops/incidents.csv", "ref": "main" } },
  "retention_months": 1 }
```

It checks everything before charging:
- you published the template, and it has a prompt;
- publish steps are active;
- the data vendor's import source is active;
- you own the alias.

At most 20 living documents per account.

`data.source` takes the same forms as a [sync](imports.md#keeping-a-file-current-syncs): `{ repository_id, path, ref }`,
`{ drive_id, item_id }` (add `"format": "csv", "worksheet": "<sheet name>"` for an Excel
workbook), or `{ file_id, format? }`, with `"format": "csv"` for a Sheet.

A run answers `201` with `{ published, id, alias, cid, content_type, cost_cents,
dba_cost_microdollars, data_provenance? }`. `data_provenance` is devicebasedauth.org's signed
statement about the data file that was read. A second run while one is still going is refused with
`409 living_running`. A run held for over two minutes (a Worker stopped mid-run) no longer blocks
the next one.

A failed run keeps the alias where it was and records `last_error` on the living document. Charges
already made stay charged, as for imports. Model refusals and cut-off answers are `502`
(`model_refused`, `model_cut_off`, `unusable_answer`) and carry `dba_cost_microdollars`.

## Running on a schedule with cronly

The create answer includes `cronly`, a ready-made cronly job:

- `cronly.job` is one entry for the `jobs` map in cronly's config (`PUT /api/config`). It is an
  `http` action that POSTs to the run route with `Authorization: {{dba.hashbin.org}}`, daily at
  06:00 UTC.
- `cronly.dba` is the body for `POST /api/jobs/<name>/dba` on cronly. It sets up the job's
  devicebasedauth.org credential with `hashbin:content:write` and a $1 monthly limit, which you
  approve on devicebasedauth.org.

Change the schedule and limit as you like. cronly gives up on an HTTP call after 30 seconds, but
the run continues on HashBin after the job hangs up. The next run sees the result in
`GET /api/living`.

## Limits

- An Excel worksheet is read as its used range, values only (what the cells show, not their
  formulas), and Microsoft's answer for it must fit in 256 KiB. A whole `.xlsx` workbook without
  `format` is binary, which a living document refuses.
- The model writes at most 8192 tokens, so the whole document must fit in one answer.
- Nothing here has run against live vendors yet.
