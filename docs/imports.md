# Imports

A publisher can import a file from their **GitHub** repository, **OneDrive or SharePoint** drive,
or **Google Drive** into HashBin. [devicebasedauth.org](https://devicebasedauth.org) reads one
fixed version of the file with the publisher's own grant (a commit, an `eTag`, a revision; never
a moving path) and signs where the bytes came from. HashBin stores the bytes as an ordinary upload
and keeps that statement on the content, shown on its page under "Where it came from" as fetched
by devicebasedauth.org ([provenance.md](provenance.md)).

HashBin charges a generated price for each import (SKU `import_run` in `GET /v1/prices`) plus the usual
upload price, and another for each setup step (`import_setup`).
devicebasedauth.org charges its import fee (cents of a cent per file) to the publisher's
devicebasedauth.org balance. The vendor account must be connected on devicebasedauth.org first
(its GitHub App, Microsoft or Google connection).

## Setting up a source

The HashBin account must be linked to devicebasedauth.org (Settings, or
`POST /api/auth/dba/link/start`).

1. `PUT /api/imports/<vendor>` (a session of the account itself) with `resources`, the
   devicebasedauth.org resources the source may read, and optionally `lifetime_days` (1–30,
   default 30):
   - `github`: `repo:<repository id>`, optionally narrowed with `path:<glob>` and `ref:<ref>`
     (release assets need the tag's `ref:refs/tags/<tag>` when refs are narrowed); add
     `"gists": true` to import Gists too (with no `resources` for Gists only);
   - `microsoft`: `drive:<drive id>` or `drive:<drive id>/path:<glob>`;
   - `google`: `file:<file id>` for each file; add `"photos": true` to import photos and videos
     picked in Google Photos (with no `resources` for Photos only).
   The answer is `202` with an `approval_url`.
2. Approve it on devicebasedauth.org: a credential for HashBin that may only read those resources
   (`github:contents:read`, plus `github:gists:read` for Gists, `ms:files:read` or
   `google:drive:read`, plus `google:photos:read` for Photos). Gists and Photos are read with
   the GitHub or Google account you connected on devicebasedauth.org, so connect it there first. Only the linked
   devicebasedauth.org account can approve it.
3. `POST /api/imports/<vendor>/finish`. HashBin checks what was approved; the source becomes
   `active`.

`GET /api/imports` shows each vendor's state; `DELETE /api/imports/<vendor>` stops the source and
revokes its credential. Changing the resources or lifetime needs a new approval. The credential
renews itself when imports run in its last week; one left unused past its lifetime, or revoked on
devicebasedauth.org (checked before every import), needs setting up again.

## Importing

`POST /api/imports/<vendor>/run` (`content:write`) with `source` and optionally
`retention_months` (1–120, default 1):

| Vendor | `source` |
|--------|----------|
| `github` | A file: `repository_id`, `path`, and `sha` or `ref` (devicebasedauth.org reads the commit `ref` points to now). A release asset: `repository_id`, `tag` and `asset` (the asset's file name). A Gist: `gist_id`, optionally `revision` (default: the current one) and `file` (needed when the Gist has several files) |
| `microsoft` | `drive_id`, `item_id`; for one worksheet of an Excel workbook as CSV, also `"format": "csv"` and `worksheet` (the sheet's name). The CSV holds the sheet's used range, values only, and the statement names the worksheet |
| `google` | `file_id`, and for Docs, Sheets and Slides a `format`: Docs `pdf`, `html`, `markdown`, `text` or `docx`; Sheets `csv`, `pdf` or `xlsx`; Slides `pdf` or `pptx`. A photo or video: `picker_session_id` and `media_item_id`, from a Google Photos Picker session (create one through devicebasedauth.org's Google proxy, `POST /api/v1/google/proxy/photospicker/v1/sessions`, and open its `pickerUri`); it is imported in its original form |

The answer is the upload's (`cid`, `url`, `expires_at`, `cost_cents` including the import's cent)
plus `provenance` (the kept statement) and `dba_cost_microdollars`. Files are limited to 10 MB. A
file that changed while devicebasedauth.org read it answers `409 import_source_changed`; try
again. Other refusals from devicebasedauth.org keep its code (for example `forbidden` when the
file is outside the approved resources).

## Keeping a file current (syncs)

A sync keeps one of your personal aliases pointing at the latest version of an imported file.
devicebasedauth.org watches the vendor; each event it routes to HashBin re-imports the file and
repoints the alias.

1. Set up the vendor's import source (above) and buy the personal alias.
2. `POST /api/imports/<vendor>/syncs` (signed in) with `source`, `alias` and optionally
   `retention_months`; the `import_setup` price. The source is the one `run` takes, except that a GitHub sync
   follows a `ref` (a branch or tag) and takes no `sha`, or follows releases with
   `{ repository_id, asset }` (each published release's asset of that name). Gists and
   Photos send no events, so they cannot be synced. The answer has the sync's `id` and its
   `route_destination`.
3. On devicebasedauth.org, create an event route with that destination:
   `POST /api/v1/github/routes` with `{ "events": ["push"], "filters": { "repository_ids":
   ["<id>"], "refs": ["refs/heads/main"] }, "destination": { "kind": "hashbin", "sync_id":
   "syn_…" } }` (`"events": ["release"]` for a release sync), or a Microsoft or Google watch
   route on the file. devicebasedauth.org charges
   its event price per delivery.

Each event costs what an import costs here (`import_run` plus the upload), and is skipped for free when
it is about another repository, ref or file, or a deletion (a release sync skips everything
but a published release). A GitHub push is imported at the pushed commit, a release at its tag. HashBin accepts only events signed by devicebasedauth.org for the account that set
the sync up, and runs each event once. `GET /api/imports/syncs` shows each sync's `runs`,
`last_cid` and `last_error`; `DELETE /api/imports/syncs/<id>` stops it (delete the route on
devicebasedauth.org too, or its deliveries keep being charged there and refused here).

## Publishing back

Content you published can be reported back to where its source lives, through
devicebasedauth.org's proxy with the import source's credential.

1. Set the source up with `publish`, the resources it may write to (a new approval):
   - `github`: `repo:<repository id>`, optionally narrowed with `environment:<name>`
     (`github:statuses:write` and `github:deployments:write`);
   - `microsoft`: `drive:<drive id>` or `drive:<drive id>/path:<glob>` (`ms:files:write`);
   - `google`: `file:<file id>` for each existing Drive file, or `folder:<folder id>` for a folder
     new files go into (`google:drive:write`).
   `resources` may be empty when `publish` is set.
2. `POST /api/imports/<vendor>/publish-back` (`content:write`, only for content you published)
   with `cid` and `target`; the `publish_back` price, plus devicebasedauth.org's proxy price for each call:

| Vendor | `target` | What happens |
|--------|----------|--------------|
| `github` | `repository_id`, `sha` (a full commit SHA), `as: "status"`, optionally `context` (default `hashbin`) and `description` | A successful commit status whose link is the content |
| `github` | `repository_id`, `sha`, `as: "deployment"`, optionally `environment` (default `hashbin`) and `description` | A Deployment of the commit and a successful deployment status whose environment URL is the content (two calls) |
| `microsoft` | `drive_id`, `path` (such as `pages/report.html`) | The content uploaded to that path, replacing a file already there |
| `google` | `file_id` | The content as a new revision of that Drive file |
| `google` | `folder_id`, `name` | A new Drive file of that name in that folder, holding the content (a multipart upload; devicebasedauth.org checks the folder against your `folder:` grant). Each call makes another file |

The answer has `url` (the content's address), the vendor's ids (`status_id`, `deployment_id`
and `deployment_status_id`, `item_id` and `web_url`, or `file_id`), `cost_cents` and
`dba_cost_microdollars`. Content over 10 MB cannot be uploaded back. A refusal from
devicebasedauth.org keeps its code, with `completed_calls`; the cent is still charged.
