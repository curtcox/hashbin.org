import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../index.js';
import { namespace } from '../../test-utils/dba-fixture.js';
import { ContentMetadata } from '../durable-objects/content-metadata.js';
import { SupplierRegistry } from '../durable-objects/supplier-registry.js';
import { UserProfile } from '../durable-objects/user-profile.js';
import { generate256tHash } from '../utils/hash256t.js';
import { validateSupplierURL } from '../utils/supplier-validation.js';

const GROUP = { name: 'Mirror', supplier_type: 'CID_GROUP', base_url: 'https://example.com/cids' };
const CONTENT = 'x'.repeat(100);
let env;

/** Call the API as `user` (null: signed out); answers { status, body }. */
async function api(method, path, body, user = 'owner') {
  const response = await worker.fetch(new Request(`http://localhost:8787${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(user ? { Authorization: `LocalDev ${user}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  }), env, { waitUntil: () => {} });
  return { status: response.status, body: await response.json() };
}

const register = async (details = GROUP, user) => (await api('POST', '/api/suppliers', details, user)).body.supplier_id;
const settled = (id, status) => vi.waitFor(async () => {
  const { body } = await api('GET', `/api/suppliers/${id}`);
  expect(body.scan_status).toBe(status);
  return body;
});

beforeEach(() => {
  env = { ENVIRONMENT: 'local' };
  for (const [binding, Class] of [['USER_PROFILES', UserProfile], ['SUPPLIER_REGISTRY', SupplierRegistry], ['CONTENT_METADATA', ContentMetadata]]) {
    env[binding] = namespace(Class, () => env);
  }
  vi.stubGlobal('fetch', vi.fn(async () => new Response('Not found', { status: 404, statusText: 'Not Found' })));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('supplier addresses', () => {
  it.each(['https://example.com', 'https://github.com/user/repo/cids', 'https://example.com:8443', 'https://172.15.0.1', 'https://172.32.0.1', 'https://[2606:4700::1]'])('allows %s', url => {
    expect(validateSupplierURL(url)).toEqual({ valid: true });
  });

  it.each([
    ['', 'URL is required'],
    ['   ', 'URL cannot be empty'],
    ['not-a-url', 'Malformed URL'],
    ['http://example.com', 'Only HTTPS URLs are allowed'],
    ['https://localhost', 'Localhost URLs are not allowed'],
    ['https://127.0.0.2', 'Localhost URLs are not allowed'],
    ['https://[::1]', 'Localhost URLs are not allowed'],
    ['https://[::]', 'Localhost URLs are not allowed'],
    ['https://[fe80::1]', 'Link-local addresses are not allowed'],
    ['https://[fd00::1]', 'Private IP addresses are not allowed'],
    ['https://[::ffff:10.0.0.1]', 'Private IP addresses are not allowed'],
    ['https://10.0.0.1', 'Private IP addresses are not allowed'],
    ['https://172.16.0.1', 'Private IP addresses are not allowed'],
    ['https://192.168.1.1', 'Private IP addresses are not allowed'],
    ['https://169.254.169.254', 'Cloud metadata endpoints are not allowed'],
    ['https://169.254.1.1', 'Link-local addresses are not allowed'],
    ['https://printer.local', 'Internal DNS domains are not allowed'],
  ])('refuses %s', (url, error) => {
    expect(validateSupplierURL(url)).toEqual({ valid: false, error });
  });
});

describe('registering a supplier', () => {
  it('needs a signed-in user', async () => {
    expect((await api('POST', '/api/suppliers', GROUP, null)).status).toBe(401);
  });

  it.each([
    [{ name: '' }, 'Supplier name is required'],
    [{ name: 'a'.repeat(101) }, 'Supplier name must be 100 characters or less'],
    [{ supplier_type: 'UNKNOWN' }, 'Supplier type must be one of: SINGLE_CID, CID_GROUP'],
    [{ base_url: 'http://example.com' }, 'Only HTTPS URLs are allowed'],
    [{ supplier_type: 'SINGLE_CID' }, 'single_cid is required for SINGLE_CID supplier type'],
    [{ supplier_type: 'SINGLE_CID', single_cid: 'invalid' }, 'Invalid CID format'],
  ])('refuses %o', async (change, message) => {
    expect(await api('POST', '/api/suppliers', { ...GROUP, ...change })).toEqual({ status: 400, body: { error: 'Validation error', message } });
  });

  it('lists a supplier, address repeats included, to its owner only', async () => {
    const ids = [await register(), await register()];
    const { body } = await api('GET', '/api/suppliers');
    expect(body.suppliers.map(supplier => supplier.supplier_id)).toEqual(ids);
    expect(body).toMatchObject({ total: 2, has_more: false });
    expect((await api('GET', '/api/suppliers', null, 'stranger')).body.suppliers).toEqual([]);
  });

  it('stops at 20 suppliers', async () => {
    for (let i = 0; i < 20; i++) await register();
    expect(await api('POST', '/api/suppliers', GROUP)).toMatchObject({ status: 400, body: { error: 'Limit exceeded' } });
  });
});

describe('scanning a supplier', () => {
  it('records a CID whose bytes match, then makes the owner wait to scan again', async () => {
    const cid = await generate256tHash(new TextEncoder().encode(CONTENT));
    fetch.mockImplementation(async () => new Response(CONTENT));
    const id = await register({ ...GROUP, supplier_type: 'SINGLE_CID', single_cid: cid });
    expect(await settled(id, 'completed')).toMatchObject({ cid_count: 1, discovered_cids: [cid], scan_error: null });
    expect((await api('POST', `/api/suppliers/${id}/scan`)).status).toBe(429);
  });

  it('fails when the bytes are not the CID', async () => {
    const cid = await generate256tHash(new TextEncoder().encode(CONTENT));
    fetch.mockImplementation(async () => new Response('y'.repeat(100)));
    const id = await register({ ...GROUP, supplier_type: 'SINGLE_CID', single_cid: cid });
    expect(await settled(id, 'failed')).toMatchObject({ cid_count: 0, scan_error: 'Content hash does not match CID' });
  });
});

describe('changing a supplier', () => {
  it('lets the owner rename, disable and delete it', async () => {
    const id = await register();
    expect((await api('PATCH', `/api/suppliers/${id}`, { name: 'Renamed', is_active: false })).body).toMatchObject({ name: 'Renamed', is_active: false });
    expect((await api('PATCH', `/api/suppliers/${id}`, { name: '' })).status).toBe(400);
    expect((await api('DELETE', `/api/suppliers/${id}`)).body).toEqual({ success: true });
    expect((await api('GET', '/api/suppliers')).body.total).toBe(0);
    expect((await api('DELETE', `/api/suppliers/${id}`)).status).toBe(404);
  });

  it('refuses anyone else', async () => {
    const id = await register();
    for (const [method, path, body] of [['PATCH', '', { name: 'Taken' }], ['DELETE', ''], ['POST', '/scan']]) {
      expect((await api(method, `/api/suppliers/${id}${path}`, body, 'stranger')).status, method).toBe(403);
    }
    expect((await api('GET', `/api/suppliers/${id}`)).body.name).toBe('Mirror');
  });
});
