/**
 * Implementation-neutral runner for spec/vectors/*.json (format hashbin-http-v1).
 *
 * It knows nothing about HashBin's code: an adapter supplies the origin, the request headers that
 * sign in as a named identity, and the 256t CID of a byte string. Any implementation that passes
 * these vectors through its own adapter conforms to spec/protocol.md.
 */
import { readFileSync, readdirSync } from 'node:fs';

export const FORMAT = 'hashbin-http-v1';
const VECTOR_DIR = new URL('./vectors/', import.meta.url);

/** Reads every suite in spec/vectors, or the named files, and checks ids are unique. */
export function readVectors(files = readdirSync(VECTOR_DIR).filter(f => f.endsWith('.json')).sort()) {
  const vectors = files.flatMap(file => {
    const suite = JSON.parse(readFileSync(new URL(file, VECTOR_DIR), 'utf8'));
    if (suite.format !== FORMAT) throw new Error(`${file}: unsupported format ${suite.format}`);
    return suite.vectors.map(v => ({ ...v, suite: file }));
  });
  const ids = vectors.map(v => v.id);
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate vector ids');
  return vectors;
}

/** Replaces {{name}}; a string that is only one variable takes the variable's own type. */
export function substitute(value, vars) {
  const get = name => {
    if (!vars.has(name)) throw new Error(`Unknown variable ${name}`);
    return vars.get(name);
  };
  if (typeof value === 'string') {
    const whole = /^\{\{([\w-]+)\}\}$/.exec(value);
    return whole ? get(whole[1]) : value.replace(/\{\{([\w-]+)\}\}/g, (_, name) => String(get(name)));
  }
  if (Array.isArray(value)) return value.map(v => substitute(v, vars));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, vars)]));
  return value;
}

const DAY_MS = 86400000;

/** Calendar months, clamped at the last day (Dec 31 + two months = Feb 28), as the server does. */
function addMonths(iso, months) {
  const date = new Date(iso);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + months);
  if (date.getUTCDate() !== day) date.setUTCDate(0);
  return date.getTime();
}

/** Compares a partial expectation; extra fields in the response are allowed. */
export async function compare(expected, actual, context, path = 'response') {
  const bad = text => [`${path}: ${text}`];
  if (expected === null || typeof expected !== 'object') {
    return expected === actual ? [] : bad(`expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
  if ('$type' in expected) {
    const ok = {
      integer: Number.isSafeInteger(actual),
      string: typeof actual === 'string' && actual.length > 0,
      time: typeof actual === 'string' && Number.isFinite(Date.parse(actual))
    }[expected.$type];
    if (ok === undefined) throw new Error(`Unknown $type ${expected.$type}`);
    return ok ? [] : bad(`expected ${expected.$type}, got ${JSON.stringify(actual)}`);
  }
  if ('$absent' in expected) return actual === undefined ? [] : bad('must be absent');
  if ('$cid_of_request' in expected) {
    const cid = await context.cid(context.requestBytes);
    return actual === cid ? [] : bad(`expected the CID of the request bytes ${cid}, got ${JSON.stringify(actual)}`);
  }
  if ('$not' in expected) return actual !== expected.$not ? [] : bad(`must not be ${JSON.stringify(actual)}`);
  if ('$min' in expected) return Number.isSafeInteger(actual) && actual >= expected.$min ? [] : bad(`expected at least ${expected.$min}, got ${JSON.stringify(actual)}`);
  if ('$months_after' in expected) {
    // Calendar months, as retention is sold; a few days' slack lets a server roll over at a month's end instead.
    const { from, months } = expected.$months_after;
    const want = addMonths(from === 'now' ? new Date().toISOString() : from, months);
    const got = Date.parse(actual);
    return Number.isFinite(got) && Math.abs(got - want) <= 3 * DAY_MS ? [] : bad(`expected about ${new Date(want).toISOString()}, got ${JSON.stringify(actual)}`);
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return bad(`expected ${expected.length} items`);
    const out = [];
    for (const [i, item] of expected.entries()) out.push(...await compare(item, actual[i], context, `${path}[${i}]`));
    return out;
  }
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return bad(`expected an object, got ${JSON.stringify(actual)}`);
  const out = [];
  for (const [key, value] of Object.entries(expected)) out.push(...await compare(value, actual[key], context, `${path}.${key}`));
  return out;
}

const at = (value, path) => path.split('.').reduce((v, key) => v?.[key], value);

function requestBody(step) {
  if (step.json !== undefined) return { bytes: new TextEncoder().encode(JSON.stringify(step.json)), type: 'application/json' };
  if (step.text !== undefined) return { bytes: new TextEncoder().encode(step.text.repeat(step.repeat ?? 1)), type: 'text/plain' };
  return { bytes: null, type: null };
}

/**
 * Runs one vector and returns its failures (empty when it passes).
 * @param {object} vector
 * @param {{origin: string, headers: (identity: string) => object, cid: (bytes: Uint8Array) => Promise<string>, fetch?: typeof fetch}} adapter
 */
export async function runVector(vector, adapter) {
  const failures = [];
  const vars = new Map([['run', `c${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`]]);
  const doFetch = adapter.fetch ?? fetch;
  try {
    for (const [i, raw] of vector.steps.entries()) {
      const label = `${vector.id} step ${i + 1}`;
      const step = substitute(raw, vars);
      const { bytes, type } = requestBody(step);
      const headers = {
        ...(step.as ? adapter.headers(`${vars.get('run')}-${step.as}`) : {}),
        ...(type ? { 'Content-Type': step.type ?? type } : {}),
        ...(step.headers ?? {})
      };
      const response = await doFetch(new URL(step.path, adapter.origin), { method: step.method ?? 'GET', headers, body: bytes });
      const text = await response.text();
      let body;
      try { body = JSON.parse(text); } catch { body = text; }
      const actual = { status: response.status, body, headers: Object.fromEntries(response.headers) };
      if (response.status >= 400 && typeof body?.error !== 'string') failures.push(`${label}: errors are JSON with an error string`);
      if ('expect' in step) failures.push(...(await compare(step.expect, actual, { cid: adapter.cid, requestBytes: bytes ?? new Uint8Array() }, label)));
      for (const [name, path] of Object.entries(step.capture ?? {})) {
        const value = at(actual, path);
        if (value === undefined || value === null) throw new Error(`${label}: nothing to capture at ${path}`);
        vars.set(name, value);
      }
      if (failures.length) break;
    }
  } catch (error) {
    failures.push(`${vector.id}: ${error.message}`);
  }
  return failures;
}
