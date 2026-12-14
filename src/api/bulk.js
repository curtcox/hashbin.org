/**
 * POST /api/bulk (B4): several content operations in one request.
 *
 * Each operation runs through `invoke` (invokeRoute in src/api-routes.js), so it is the same
 * route, access check, caveats and charge as the single-item API: a bulk request can do no more
 * than the requests it replaces. Operations run in order, one at a time, so balance checks see
 * earlier charges. Uploads stay one per request (or /api/uploads for big files): their bodies
 * are the bytes, which would not fit one JSON request.
 */

export const MAX_BULK_OPERATIONS = 100;
const CID = /^[A-Za-z0-9_-]{1,200}$/;
const jsonError = (status, error, message) => Response.json({ error, message }, { status });

/** The scopes that reach /api/bulk: one of the operations' own. Each operation rechecks its own. */
export const BULK_ACCESS = ['uploads:read', 'content:extend', 'content:delete'];

const OPERATIONS = {
  info: op => ['GET', `/api/content/${op.cid}`],
  extend: (op, budget) => {
    const caps = [op.max_cost_cents, budget].filter(value => value !== undefined);
    const body = { months_to_add: op.months_to_add, ...(caps.length ? { max_cost_cents: Math.min(...caps) } : {}) };
    return ['POST', `/api/content/${op.cid}/extend`, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }];
  },
  delete: op => ['DELETE', `/api/content/${op.cid}`]
};

const nonNegativeInteger = value => value === undefined || (Number.isSafeInteger(value) && value >= 0);

function invalid(op, index) {
  if (!op || typeof op !== 'object' || Array.isArray(op)) return `operations[${index}] must be an object`;
  if (!Object.hasOwn(OPERATIONS, op.op)) return `operations[${index}].op must be one of ${Object.keys(OPERATIONS).join(', ')}`;
  if (typeof op.cid !== 'string' || !CID.test(op.cid)) return `operations[${index}].cid is not a CID`;
  if (op.op === 'extend' && !nonNegativeInteger(op.max_cost_cents)) return `operations[${index}].max_cost_cents must be a non-negative integer`;
  return null;
}

async function readBody(response) {
  try { return await response.json(); } catch { return null; }
}

/**
 * Run a bulk request. Body: `{ operations: [{ op: 'info'|'extend'|'delete', cid, months_to_add?,
 * max_cost_cents? }], max_total_cost_cents?, stop_on_error? }`. Every operation is validated
 * before any runs. `max_total_cost_cents` caps what extensions may spend together: each one is
 * sent with the budget left as its `max_cost_cents`, so one that would pass it is refused (409
 * `max_cost_exceeded`) without being charged.
 * @param {Request} request
 * @param {(method: string, path: string, init?: object) => Promise<Response>} invoke
 * @returns {Promise<Response>} 200 with one result per operation run, in order
 */
export async function handleBulk(request, invoke) {
  let data;
  try { data = await request.json(); } catch { return jsonError(400, 'invalid_json', 'Body must be JSON'); }
  const operations = data?.operations;
  if (!Array.isArray(operations) || operations.length === 0) return jsonError(400, 'invalid_operations', 'operations must be a non-empty array');
  if (operations.length > MAX_BULK_OPERATIONS) return jsonError(400, 'too_many_operations', `At most ${MAX_BULK_OPERATIONS} operations per request`);
  if (!nonNegativeInteger(data.max_total_cost_cents)) return jsonError(400, 'invalid_max_cost', 'max_total_cost_cents must be a non-negative integer');
  for (const [index, op] of operations.entries()) {
    const problem = invalid(op, index);
    if (problem) return Response.json({ error: 'invalid_operation', message: problem, index }, { status: 400 });
  }

  const results = [];
  let costCents = 0;
  let balanceCents;
  for (const [index, op] of operations.entries()) {
    const budget = data.max_total_cost_cents === undefined ? undefined : Math.max(0, Math.floor(data.max_total_cost_cents - costCents));
    const [method, path, init] = OPERATIONS[op.op](op, budget);
    let response;
    try { response = await invoke(method, path, init); } catch { response = Response.json({ error: 'operation_failed' }, { status: 500 }); }
    const body = await readBody(response);
    results.push({ index, op: op.op, cid: op.cid, status: response.status, ok: response.ok, body });
    if (response.ok && Number.isFinite(body?.cost_cents)) costCents += body.cost_cents;
    if (Number.isFinite(body?.new_balance_cents)) balanceCents = body.new_balance_cents;
    if (!response.ok && data.stop_on_error === true) break;
  }

  const succeeded = results.filter(result => result.ok).length;
  return Response.json({
    results,
    succeeded,
    failed: results.length - succeeded,
    skipped: operations.length - results.length,
    cost_cents: costCents,
    ...(balanceCents === undefined ? {} : { new_balance_cents: balanceCents })
  });
}
