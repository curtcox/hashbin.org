# Shared aliases and safe saves

A [personal alias](../frontend/docs/aliases.html) can be used as one current version of a document
that several devices, and several accounts, keep up to date. Two things make that safe: a change
can say which version it started from, and an owner can invite other accounts to a name. The first
user is Todo's named lists (`/groceries`).

## Saving without overwriting something unseen

`PUT /api/user/aliases/personal/{name}` takes `{ cid, expected_cid? }`. With `expected_cid`, the
name moves only if it still points there. Otherwise nothing changes and the answer is

```json
{ "error": "alias_changed",
  "current": { "cid": "…", "changed_at": "2026-12-19T15:04:05.000Z",
               "changed_by": { "you": false, "label": "Ben" } } }
```

with status `409`. Load `current.cid`, reconcile, and try again with it as `expected_cid`. If the
name already points at `cid`, the answer is `200` and nothing is counted, so a save whose answer
was lost can be repeated. Without `expected_cid` the name moves whatever it pointed at.

`GET /api/user/aliases/personal/{name}` (`aliases:read`) is where the name points right now. It
is never cached, unlike `/resolve`, which may be a minute old:

```json
{ "alias": { "name": "groceries", "cid": "…", "role": "owner", "shared": true,
  "paid_through": "…", "created_at": "…", "changed_at": "…", "changed_by": { "you": true, "label": null },
  "history": [{ "cid": "…", "at": "…", "by": { "you": false, "label": "Ben" } }],
  "auto_renew": false, "members": [{ "id": "mem_…", "label": "Ben", "joined_at": "…" }], "open_invites": 0 } }
```

- `history` is the last 20 versions the name pointed at before this one, newest first. It keeps
  CIDs, not content: each version lasts as long as its own retention.
- A `label` of `null` is the owner. `you` means your account, on any device.
- Members get the same without `auto_renew`, `members` and `open_invites`.

## Sharing a name

| Route | Scope | Does |
|-------|-------|------|
| `POST /api/user/aliases/personal/{name}/invites` | `aliases:share` | `{ invite, code, name, expires_at }` |
| `POST /api/user/aliases/joined` | `aliases:share` | `{ invite, code, label, name? }` joins; answers the alias |
| `DELETE /api/user/aliases/personal/{name}/members/{id}` | `aliases:share` | The owner removes an account |
| `DELETE /api/user/aliases/personal/{name}` | `aliases:write` | On a joined name: leave it |

- **An invitation has two halves.** `invite` says where the name is and may go in a link. `code`
  is a one-time secret that never belongs in a URL (PRINCIPLES.md §5.7): show it beside the link
  for the other person to type. It works for one account, for 7 days, with 5 guesses.
- **Joining** gives the account the same `GET` and `PUT` on the name. If it already has that name,
  the answer is `409 name_taken` and the invitation is not used up: send another `name`. The
  `label` (1–40 characters) is what the others see beside that account's changes. Account IDs and
  email addresses are never shown to anyone.
- **Ending it.** Removal takes effect at once: the removed account's next request is
  `410 share_ended`. It is the same answer when the owner deletes the name or closes their account.
  Versions already published stay readable by anyone who has their CID, as all content does.
- A joined name is listed under `joined` in `GET /api/user/aliases`. It does not resolve as `@name`.

## Costs and limits

The owner pays for the name (1¢ a month) and sharing it costs nothing more. Each account pays for
the versions it publishes. Every change to a name, by anyone, counts toward the **owner's** daily
alias changes, which is what keeps the name inside its price. Limits: 20 members and 10 open
invitations for each name, and 100 joined names for each account. After the paid term ends members
can still read the name until its 30-day grace is over, but not change it (`410 alias_expired`).

A credential limited to some CIDs cannot share or join, and sees only those CIDs.
