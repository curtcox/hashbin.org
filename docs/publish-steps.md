# Publish steps

A publisher can have a model write a **summary**, **alt text** (PNG, JPEG, WebP and GIF images up
to 700 KB), a **translation**, or a **title and keywords** for content they published on HashBin.
The model runs on the publisher's own [devicebasedauth.org](https://devicebasedauth.org) account:
its model broker calls a Claude, OpenAI or Gemini model through a provider link the publisher
created there, so the model usage is billed by that provider, and devicebasedauth.org charges its
broker fee to the publisher's devicebasedauth.org balance. HashBin charges its generated price for each step
it runs and for each setup step (SKUs `publish_step` and `publish_steps_setup` in `GET /v1/prices`).

Content is immutable, so steps never change it. Their results are **notes** kept beside it.

## Setting up

The HashBin account must be linked to devicebasedauth.org first (Settings, or
`POST /api/auth/dba/link/start`).

1. `PUT /api/steps` (a session of the account itself) with `provider` (`anthropic`, `openai` or
   `google`), `model`, `steps` (some of `summary`, `alt_text`, `translation`, `metadata`),
   `language` when `translation` is listed, optional `instructions` (up to 2000 characters) and
   `link` (a devicebasedauth.org provider link id), `budget_usd_per_month` (the most
   devicebasedauth.org fees the steps may spend in a month, enforced by devicebasedauth.org) and
   `lifetime_days` (1–30, default 30), and optionally `auto` (`public` or `private`; see below).
   The answer is `202` with an `approval_url`.
2. Approve it on devicebasedauth.org: a credential for HashBin that may call exactly that model,
   within the monthly limit. Only the linked devicebasedauth.org account can approve it.
3. `POST /api/steps/finish`. HashBin checks what was approved and the steps become `active`.

Changing `steps`, `language`, `instructions` or `auto` applies at once; changing the provider, model,
budget or lifetime needs a new approval (the old credential is revoked). `GET /api/steps` shows the
state; `DELETE /api/steps` stops the steps and revokes the credential.

The credential renews itself when steps run in its last week. If it goes unused past its lifetime,
or is revoked on devicebasedauth.org (checked before every run), set the steps up again.

## Running steps

`POST /api/content/<cid>/steps` with `{ "steps": [...] }` (default: all configured steps) and
optionally `"public": false`. Only the content's publisher can run them; apps need `content:write`.
The answer has the notes, each step's result (`ok`, or the reason it failed, such as
`credential_budget_reached`), `cost_cents` and devicebasedauth.org's `dba_cost_microdollars`.
A failed step is still charged its cent: HashBin did the work.

The content goes to the model as data, separately from the instructions, and the model must answer
with a fixed JSON shape. Text is sent up to its first 64 KB.

`GET /api/content/<cid>/notes` (public) returns the publisher's public notes and which model they
chose to write them.

## Automatic steps

With `auto` set, every new upload by the account (from the site, an API key, an app or a
devicebasedauth.org credential) runs the configured steps that fit it, just after HashBin answers
the upload: text gets `summary`, `translation` and `metadata`, images `alt_text`. Steps that do not
fit are neither run nor charged. The notes are public with `auto: "public"` and kept private with
`auto: "private"`. The account pays the usual price a step from its own balance (not an app's or
credential's spending limit, since the account chose the steps), and devicebasedauth.org's broker
fee comes from its monthly budget as for any run. Re-uploading content that already exists only
extends it and runs nothing. When the balance, the credential or the monthly budget runs out, the
upload still succeeds and the steps are skipped or recorded as failed.
