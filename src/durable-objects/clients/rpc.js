/**
 * Shared internal RPC helpers for Durable Object clients.
 * Only modules in src/durable-objects/clients/ resolve DO stubs and construct internal URLs.
 */

const INTERNAL_ORIGIN = 'https://internal';

/** Resolve a Durable Object stub by name. */
export function stub(binding, name) {
  return binding.get(binding.idFromName(name));
}

/** Format an optional query string from a string, URLSearchParams, or plain object. */
export function withQuery(path, query) {
  if (!query) return path;
  if (typeof query === 'string') {
    return query.startsWith('?') ? `${path}${query}` : `${path}?${query}`;
  }
  const params = query instanceof URLSearchParams ? query : new URLSearchParams(
    Object.entries(query).filter(([, value]) => value !== undefined && value !== null).map(([k, v]) => [k, String(v)])
  );
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

/** Send an internal request to a Durable Object stub. */
export function doFetch(doStub, path, { method = 'GET', body, rawBody, headers, signal } = {}) {
  const init = { method };
  if (rawBody !== undefined) {
    init.body = rawBody;
    if (headers) init.headers = headers;
  } else if (body !== undefined) {
    init.headers = { 'content-type': 'application/json', ...headers };
    init.body = JSON.stringify(body);
  } else if (headers) {
    init.headers = headers;
  }
  if (signal) init.signal = signal;
  return doStub.fetch(new Request(`${INTERNAL_ORIGIN}${path}`, init));
}

export const doGet = (doStub, path, options) => doFetch(doStub, path, { ...options, method: 'GET' });
export const doPost = (doStub, path, body, options) => doFetch(doStub, path, { ...options, method: 'POST', body });
export const doPut = (doStub, path, body, options) => doFetch(doStub, path, { ...options, method: 'PUT', body });
export const doPatch = (doStub, path, body, options) => doFetch(doStub, path, { ...options, method: 'PATCH', body });
export const doDelete = (doStub, path, options) => doFetch(doStub, path, { ...options, method: 'DELETE' });

/** Read all raw storage entries from any Durable Object via its internal backup endpoint. */
export const readBackupEntries = (binding, name) => doGet(stub(binding, name), '/__backup');

/** Write raw storage entries into any Durable Object via its internal restore endpoint. */
export const restoreBackupEntries = (binding, name, { entries, overwrite = false }) =>
  doPost(stub(binding, name), '/__restore', { entries, overwrite });

/** Verify a Durable Object namespace binding can resolve a stub by name. */
export const probeBinding = (binding, name) => Boolean(stub(binding, name));
