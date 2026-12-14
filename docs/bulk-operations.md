# Bulk content operations: POST /api/bulk

Up to 100 content operations in one request, run in order, one at a time:

```json
{ "operations": [
    { "op": "extend", "cid": "…", "months_to_add": 12, "max_cost_cents": 50 },
    { "op": "info", "cid": "…" },
    { "op": "delete", "cid": "…" } ],
  "max_total_cost_cents": 200, "stop_on_error": false }
```

Each operation runs its own route (`POST /api/content/{cid}/extend`, `GET /api/content/{cid}`,
`DELETE /api/content/{cid}`) with that route's scope, caveats and price, so a credential can do
nothing in bulk that it could not do one request at a time. Reaching `/api/bulk` needs one of
`uploads:read`, `content:extend` or `content:delete`. Every operation is checked before any
runs (`400 invalid_operation` with its `index`). `max_total_cost_cents` caps what the
extensions spend together: each is sent with the budget left as its `max_cost_cents`, so one that
would pass it gets `409 max_cost_exceeded` and is not charged. With `stop_on_error`, the first
failure ends the run.

The answer is `200` with `results` (`index`, `op`, `cid`, `status`, `ok` and the route's own
`body`, per operation run), `succeeded`, `failed`, `skipped`, `cost_cents` (the total charged)
and `new_balance_cents` when an operation reported it; the money headers carry the total.
Uploads stay one per request (or `POST /api/uploads` for big files).

The handler is `src/api/bulk.js`.
