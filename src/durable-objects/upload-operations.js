/** Called inside UserProfile's serialized request queue. Claims never expire or become runnable again. */
import { priceFields } from '../utils/money.js';
import { uploadOperationDescriptor, uploadOperationResource } from '../utils/upload-operation.js';
import { COST_POLICY } from '../utils/cost-policy.js';
import { getContentSize } from '../utils/hash256t.js';
import { jsonResponse as json } from '../api/conventions.js';

const publicRow = row => row && ({ ...row.descriptor, state: row.state, receipt: row.receipt });

export async function handleUploadOperations(owner, request) {
  const { descriptor: input, claim, receipt } = await request.json();
  const descriptor = uploadOperationDescriptor(input), resource = uploadOperationResource(descriptor);
  if (!descriptor || input.version !== 1) return json({ error: 'invalid_operation' }, 400);
  const profile = await owner.state.storage.get('profile');
  if (!profile || profile.deleted_at || profile.migrated_to || profile.alias_move_to) return json({ error: 'account_unavailable' }, 409);
  const rows = (await owner.state.storage.get('upload-operations')) || [];
  const row = rows.find(row => row.descriptor.id === descriptor.id);
  if (row && uploadOperationResource(row.descriptor) !== resource) return json({ error: 'operation_conflict' }, 409);
  const action = new URL(request.url).pathname.split('/').pop();
  if (action === 'read') return json({ operation: publicRow(row) || null });
  if (action === 'claim') {
    if (row) return json({ error: 'operation_already_claimed', operation: publicRow(row) }, 409);
    if (rows.length >= COST_POLICY.uploadOperationsPerAccount) return json({ error: 'operation_capacity' }, 409);
    const next = { descriptor, state: 'unconfirmed', receipt: null, claim: crypto.randomUUID() };
    // Persist uncertainty before returning the sole dispatch token. Failed writes never authorize work.
    await owner.state.storage.put('upload-operations', [...rows, next]);
    return json({ claim: next.claim });
  }
  if (action !== 'finish' || !row || typeof claim !== 'string' || row.claim !== claim || row.state !== 'unconfirmed') return json({ error: 'operation_not_claimed' }, 409);
  if (!receipt || receipt.cid !== descriptor.cid || receipt.size_bytes !== getContentSize(descriptor.cid) || receipt.size_bytes <= 0 ||
      !Number.isFinite(receipt.cost_cents) || receipt.cost_cents < 0 || receipt.cost_cents > descriptor.max_cost_cents ||
      typeof receipt.expires_at !== 'string' || !Number.isFinite(Date.parse(receipt.expires_at))) return json({ error: 'invalid_operation_receipt' }, 400);
  const next = { ...row, state: 'stored', receipt: { cid: receipt.cid, size_bytes: receipt.size_bytes,
    cost_cents: priceFields(receipt.cost_cents).cost_cents, expires_at: receipt.expires_at } };
  await owner.state.storage.put('upload-operations', rows.map(old => old === row ? next : old));
  return json({ operation: publicRow(next) });
}
