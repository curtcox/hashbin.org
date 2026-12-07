/** Versioned semantic identity for a single raw publishing operation. No body or credentials. */
import { validate256tCID } from './hash256t.js';
import { COST_POLICY } from './cost-policy.js';

export function uploadOperationDescriptor(value) {
  if (!value || typeof value.cid !== 'string' || !validate256tCID(value.cid) ||
      typeof value.id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value.id) ||
      !Number.isSafeInteger(value.retention_months) || value.retention_months < 1 || value.retention_months > COST_POLICY.maxRetentionMonths ||
      !Number.isSafeInteger(value.max_cost_cents) || value.max_cost_cents < 0 ||
      typeof value.content_type !== 'string' || value.content_type.length > 128 ||
      !/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(value.content_type)) return null;
  return { version: 1, id: value.id, cid: value.cid, retention_months: value.retention_months,
    max_cost_cents: value.max_cost_cents, content_type: value.content_type };
}

export function uploadOperationResource(value) {
  const d = uploadOperationDescriptor(value);
  if (!d) return undefined;
  const resource = `/api/content/${d.cid}/operations/${d.id}?retention_months=${d.retention_months}&max_cost_cents=${d.max_cost_cents}&content_type=${encodeURIComponent(d.content_type)}`;
  return resource.length <= 256 ? resource : undefined; // DBA's exact-resource limit.
}

export function operationFromRequest(request) {
  if (!['GET', 'POST'].includes(request.method)) return null;
  const u = new URL(request.url), m = /^\/api\/content\/([A-Za-z0-9_-]{8,94})\/operations\/([0-9a-f-]{36})$/.exec(u.pathname);
  if (!m || [...u.searchParams.keys()].some(key => !['retention_months', 'max_cost_cents', 'content_type', 'expected_account'].includes(key)) ||
      ['retention_months', 'max_cost_cents', 'content_type'].some(key => u.searchParams.getAll(key).length !== 1) ||
      u.searchParams.getAll('expected_account').length > 1 ||
      !/^(0|[1-9][0-9]*)$/.test(u.searchParams.get('retention_months')) ||
      !/^(0|[1-9][0-9]*)$/.test(u.searchParams.get('max_cost_cents'))) return null;
  const descriptor = uploadOperationDescriptor({ id: m[2], cid: m[1], retention_months: Number(u.searchParams.get('retention_months')),
    max_cost_cents: Number(u.searchParams.get('max_cost_cents')), content_type: u.searchParams.get('content_type') });
  return uploadOperationResource(descriptor) ? descriptor : null;
}
