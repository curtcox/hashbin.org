import { CID_PATTERN, decodeLengthPrefix, isInlineContent, extractInlineContent } from '../../shared/content.js';
import { baseHeaders, textResponse } from '../../shared/headers.js';
import { parseIdentity, confirmedFunding, takeFundedDownload, hardStopped, handshake } from './funding.js';
import { exclusive } from './mutex.js';
import { countOutcome, claimReport, settleReport, scheduleFlush } from './availability.js';
import { COST_POLICY, identifiedDownloadPriceUc, FUNDED_LEASE_COST_DOLLARS } from '../../../src/utils/cost-policy.js';
import { aliasSafety, resolveAlias, sampleAliasResolution } from '../../../src/utils/alias-resolution.js';
import { contentStore } from '../../../src/providers/storage/index.js';
const MAX_REQUESTS_PER_WINDOW = 30;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const ipWindows = new Map();
const budgetsByEnv = new WeakMap();
const MAX_LOCAL_ENTRIES = 10000;

function trim(map) {
  if (map.size >= MAX_LOCAL_ENTRIES) map.delete(map.keys().next().value);
}

async function takeDownload(env, cid, funded = false, payment = {}) {
  const budgetKey = `${cid}:${funded}`;
  if (!env.CONTENT_METADATA) return 503;
  let budgets = budgetsByEnv.get(env);
  if (!budgets) { budgets = new Map(); budgetsByEnv.set(env, budgets); }
  let lease = budgets.get(budgetKey);
  if (!lease) { trim(budgets); lease = {}; budgets.set(budgetKey, lease); }
  return exclusive(lease, async () => {
    if (!lease.expires_at || lease.expires_at <= Date.now()) {
      // Availability counts ride the reservation a busy file makes anyway (S23).
      const report = claimReport(env, cid);
      let accepted = false;
      try {
        const response = await env.CONTENT_METADATA.get(env.CONTENT_METADATA.idFromName(cid))
          .fetch(new Request(`https://internal/download/reserve${funded ? '?funded=true' : ''}`, { method: 'POST',
            ...(report ? { body: JSON.stringify({ report }) } : {}) }));
        const result = { ...await response.json(), status: response.status };
        accepted = result.report_accepted === true;
        if (!Number.isInteger(result.count) || result.count < 0 || result.count > COST_POLICY.leaseSize ||
          (result.count > 0 && (!Number.isFinite(result.expires_at) || result.expires_at <= Date.now() ||
            result.expires_at > Date.now() + COST_POLICY.leaseSeconds * 1000))) {
          throw new Error('Invalid download reservation');
        }
        Object.assign(lease, { reason: undefined, source: undefined, suppliers: undefined }, result, { expires_at: result.expires_at || Date.now() + 60000 });
      } catch {
        Object.assign(lease, { count: 0, status: 503, expires_at: Date.now() + 60000 });
        return 503;
      } finally { settleReport(env, cid, report, accepted); }
    }
    if (!lease.count) {
      payment.reason = lease.reason === 'brake' ? 'brake' : 'allowance';
      if (lease.status === 404) payment.suppliers = supplierUrls(lease.suppliers);
      return lease.status >= 400 ? lease.status : 429;
    }
    payment.source = lease.source === 'purchased' ? 'purchased' : 'included';
    lease.count -= 1;
    if (!lease.count) lease.expires_at = 0;
    return null;
  });
}

// Only https URLs, at most three, as ContentMetadata sends them for an expired file (B10).
function supplierUrls(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 3).filter(url => {
    try { return typeof url === 'string' && new URL(url).protocol === 'https:'; } catch { return false; }
  });
}

function sampleDownload(env, cid, status, cacheHit, payer = 'anon', price = 0, newLease = false) {
  if (env.DOWNLOAD_ANALYTICS && Math.random() < 0.01) {
    try {
      env.DOWNLOAD_ANALYTICS.writeDataPoint({ indexes: [cid], blobs: [cid, String(status), cacheHit ? 'hit' : 'miss', payer], doubles: [100, payer === 'funded' ? price / 1e8 * 100 : 0, newLease ? FUNDED_LEASE_COST_DOLLARS * 100 : 0] });
    } catch (error) { console.warn('Download sampling failed', error.message); }
  }
}

const MIME_TYPES = {
  txt: 'text/plain',
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  csv: 'text/csv',
  xml: 'text/xml',
  md: 'text/markdown',
  js: 'application/javascript',
  mjs: 'application/javascript',
  json: 'application/json',
  pdf: 'application/pdf',
  zip: 'application/zip',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm'
};

function getMimeType(extension, fallback = 'application/octet-stream') {
  if (!extension) {
    return fallback;
  }
  return MIME_TYPES[String(extension).replace(/^\./, '').toLowerCase()] || 'application/octet-stream';
}

function enforceRateLimit(request) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const now = Date.now();
  const existing = ipWindows.get(ip);

  if (!existing || now >= existing.resetAt) {
    trim(ipWindows);
    ipWindows.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return null;
  }

  if (existing.count >= MAX_REQUESTS_PER_WINDOW) {
    const retryAfter = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return textResponse(429, 'Rate limited', {
      'Retry-After': String(retryAfter)
    });
  }

  existing.count += 1;
  return null;
}

// Every 429 says why, and where to see the file's numbers (todo/availability_stats.md section 4).
function limitedResponse(payment, reason, response = textResponse(429, 'Download allowance unavailable', { 'Retry-After': '60' })) {
  payment.reason = reason;
  return response;
}

async function serveAlias(request, env, name, strict) {
  let response;
  let cacheHit = false;
  const limited = enforceRateLimit(request);
  if (limited) response = limited;
  else {
    try {
      const safety = await aliasSafety(env);
      if (safety.hard_stop || safety.brake) response = textResponse(safety.hard_stop ? 503 : 429,
        'Alias resolution temporarily stopped', { 'Retry-After': '60' });
      else {
        let identity;
        try { identity = await parseIdentity(request, env, undefined, undefined, strict, ['aliases:read', 'downloads:spend']); }
        catch { response = textResponse(401, 'Invalid or missing download credential'); }
        if (!response) {
          const result = await resolveAlias(env, name, identity);
          cacheHit = Boolean(result.cacheHit);
          const cacheControl = identity ? 'private, no-store' : `public, max-age=${Math.max(0, Math.min(60,
            Math.floor((result.cacheUntil - Date.now()) / 1000)))}`;
          response = result.cid ? new Response(null, { status: 302, headers: baseHeaders({
            Location: `${strict ? '/a' : ''}/${result.cid}`,
            'Cache-Control': cacheControl, 'Referrer-Policy': 'no-referrer'
          }) }) : textResponse(result.status, result.error, { 'Cache-Control': identity ? 'private, no-store' : 'public, max-age=60' });
        }
      }
    } catch { response = textResponse(503, 'Alias resolution unavailable', { 'Retry-After': '60' }); }
  }
  if (!response.headers.has('Cache-Control')) response.headers.set('Cache-Control', 'private, no-store');
  sampleAliasResolution(env, name, response.status, cacheHit);
  return response;
}

async function loadMeta(env, cid) {
  const metaObject = await contentStore(env).get(`${cid}.meta`);
  if (!metaObject) {
    return null;
  }

  try {
    return await metaObject.json();
  } catch {
    return null;
  }
}

async function serveContent(request, env, cid, extension = null, ctx = null, identity = null, payment = {}) {
  if (!CID_PATTERN.test(extension ? `${cid}.${extension}` : cid)) {
    return textResponse(404, 'Not found');
  }

  if (await hardStopped(env)) return textResponse(503, 'Downloads temporarily stopped', { 'Retry-After': '60' });
  const inline = isInlineContent(cid);
  const price = identifiedDownloadPriceUc(decodeLengthPrefix(cid.slice(0, 8)));
  payment.price = price;
  const confirmation = identity ? await confirmedFunding(env, identity, price, cid) : null;
  if (confirmation?.invalid) { enforceRateLimit(request); return textResponse(401, 'Invalid download identity'); }
  if (!confirmation?.funded) {
    if (identity) payment.payer = 'exhausted';
    const limited = enforceRateLimit(request);
    if (limited) return limitedResponse(payment, 'requester', limited);
  }
  const allowance = inline ? null : await takeDownload(env, cid, Boolean(confirmation?.funded), payment);
  if (allowance === 404 && payment.suppliers?.length) {
    // Expired here, still held by verified suppliers: redirect, never proxy (B10). Clients
    // verify the bytes against the CID. Redirects count under the per-requester limit.
    const limited = confirmation?.funded ? enforceRateLimit(request) : null;
    if (limited) return limitedResponse(payment, 'requester', limited);
    const location = payment.suppliers[Math.floor(Math.random() * payment.suppliers.length)];
    return new Response(null, { status: 302, headers: baseHeaders({ Location: location,
      'X-HashBin-Source': 'redirect', 'Cache-Control': 'private, no-store' }) });
  }
  if (allowance && allowance !== 429) return textResponse(allowance,
    allowance === 451 ? 'Unavailable for legal reasons' : 'Download allowance unavailable', { 'Retry-After': '60' });
  if (!inline && !allowance) {
    payment.analyticsPayer = 'file';
    payment.payer = payment.payer === 'exhausted' ? 'exhausted' : 'file';
  }
  else if (identity) {
    const funding = confirmation?.funded ? await takeFundedDownload(env, identity, price, ctx, inline ? null : cid) : { funded: false };
    if (funding.invalid) { enforceRateLimit(request); return textResponse(401, 'Invalid download identity'); }
    if (funding.funded) { payment.payer = 'funded'; payment.newLease = funding.new_lease; payment.source = 'funded'; }
    else {
      payment.payer = 'exhausted';
      // A cached confirmation may outlive the last affordable request.
      if (confirmation?.funded) {
        const limited = enforceRateLimit(request);
        if (limited) return limitedResponse(payment, 'requester', limited);
      }
      if (!inline || env.COST_SAFETY_ALLOWANCE_ONLY === 'true') return limitedResponse(payment, 'budget');
    }
  } else if (allowance || env.COST_SAFETY_ALLOWANCE_ONLY === 'true') {
    return limitedResponse(payment, payment.reason || 'allowance');
  }

  // Normalize irrelevant query strings; GET and HEAD share a GET cache key.
  const cacheUrl = new URL(`https://256t.us/${extension ? `${cid}.${extension}` : cid}`);
  if (new URL(request.url).searchParams.get('download') === 'true') cacheUrl.searchParams.set('download', 'true');
  const cacheKey = new Request(cacheUrl.toString());
  const cache = globalThis.caches?.default;
  const hit = await cache?.match(cacheKey);
  const validUntil = Number(hit?.headers.get('X-Cache-Until') || 0);
  if (hit && validUntil > Date.now()) {
    payment.cacheHit = true;
    const headers = new Headers(hit.headers);
    headers.set('X-Cache', 'HIT');
    headers.set('Cache-Control', `public, max-age=${Math.max(0, Math.floor((validUntil - Date.now()) / 1000))}`);
    return new Response(request.method === 'HEAD' ? null : hit.body, { status: 200, headers });
  }

  const meta = await loadMeta(env, cid);
  // Legacy sidecars need marker reads until rewritten by the owning metadata DO.
  if (meta?.version !== 2) {
    if (await contentStore(env).head(`${cid}.deleted`)) return textResponse(404, 'Not found');
    if (await contentStore(env).head(`${cid}.disputed`)) return textResponse(451, 'Unavailable for legal reasons');
  }
  if (meta?.deleted) return textResponse(404, 'Not found');
  if (meta?.disputed) return textResponse(451, 'Unavailable for legal reasons');
  if (meta?.expires_at && new Date(meta.expires_at).getTime() <= Date.now()) return textResponse(404, 'Not found');
  const ttl = Math.min(COST_POLICY.cacheSeconds, meta?.expires_at
    ? Math.floor((new Date(meta.expires_at).getTime() - Date.now()) / 1000) : COST_POLICY.cacheSeconds);
  const finish = async response => {
    response.headers.set('Cache-Control', `public, max-age=${Math.max(0, ttl)}`);
    response.headers.set('X-Cache', 'MISS');
    response.headers.set('X-Cache-Until', String(Date.now() + Math.max(0, ttl) * 1000));
    if (cache && request.method === 'GET' && ttl > 0) {
      const write = cache.put(cacheKey, response.clone()).catch(error => console.warn('Cache write failed', error.message));
      if (ctx?.waitUntil) ctx.waitUntil(write); else await write;
    }
    return response;
  };

  const url = new URL(request.url);
  const forceDownload = url.searchParams.get('download') === 'true';
  const method = request.method;

  if (isInlineContent(cid)) {
    let content;
    try {
      content = extractInlineContent(cid);
    } catch {
      return textResponse(404, 'Not found');
    }

    const headers = baseHeaders({
      'content-type': getMimeType(extension, 'application/octet-stream'),
      'content-length': String(content.byteLength)
    });

    if (forceDownload) {
      headers['Content-Disposition'] = `attachment; filename="${extension ? `${cid}.${extension}` : cid}"`;
    }

    if (method === 'HEAD') {
      return finish(new Response(null, { status: 200, headers }));
    }

    return finish(new Response(content, { status: 200, headers }));
  }

  const object = await contentStore(env).get(cid);
  if (!object) {
    return textResponse(404, 'Not found');
  }

  const headers = baseHeaders({
    'content-type': getMimeType(extension, object.httpMetadata?.contentType || 'application/octet-stream'),
    'content-length': String(object.size)
  });

  if (forceDownload) {
    headers['Content-Disposition'] = `attachment; filename="${extension ? `${cid}.${extension}` : cid}"`;
  }

  if (method === 'HEAD') {
    return finish(new Response(null, { status: 200, headers }));
  }

  return finish(new Response(object.body, {
    status: 200,
    headers
  }));
}

async function linkAvailability(response, cid, reason) {
  const limited = response.status === 429 ? reason || 'allowance' : null;
  const page = `https://hashbin.org/info.html?cid=${encodeURIComponent(cid)}${limited ? `&limited=${limited}` : ''}#availability`;
  const headers = new Headers(response.headers);
  headers.set('Link', `<${page}>; rel="help"`);
  if (limited) headers.set('X-HashBin-Limit-Reason', limited);
  const body = await response.text();
  return new Response(`${body}\nSee availability for this file: ${page}\n`, { status: response.status, headers });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.hostname === 'www.256t.us') {
      const redirectUrl = new URL(request.url);
      redirectUrl.hostname = '256t.us';
      return Response.redirect(redirectUrl.toString(), 301);
    }

    if (url.pathname === '/health' && request.method === 'GET') {
      return textResponse(200, 'OK');
    }

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: baseHeaders({
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, X-API-Key, DPoP', 'Access-Control-Max-Age': '86400'
    }) });
    if (url.pathname === '/_/session' && request.method === 'GET') {
      try { return await handshake(request, env); }
      catch { return textResponse(503, 'Session temporarily unavailable'); }
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return textResponse(405, 'Method not allowed');
    }

    const signed = url.pathname.match(/^\/s\/([^/]+)\/([^/]+)$/);
    const strict = url.pathname.startsWith('/a/') || url.pathname.startsWith('/s/');
    const filePath = signed ? signed[2] : url.pathname.replace(/^\/a\//, '/').slice(1);
    const alias = filePath.match(/^@([^/]+)$/);
    if (alias && !signed) return serveAlias(request, env, alias[1], strict);
    const match = filePath.match(CID_PATTERN);
    if (!match) {
      return textResponse(404, 'Not found');
    }

    let identity;
    try { identity = await parseIdentity(request, env, match[1], signed?.[1], strict); }
    catch {
      enforceRateLimit(request); // Invalid credentials count but never trigger a DO lookup on funded paths.
      sampleDownload(env, match[1], 401, false);
      return textResponse(401, 'Invalid or missing download credential');
    }
    const payment = {};
    let response;
    try {
      const delivery = serveContent(request, env, match[1], match[2] || null, ctx, identity, payment);
      // Keep queued work alive if its client disconnects while another request
      // owns a lease operation. Its finally block must release the next waiter.
      ctx?.waitUntil(delivery.catch(() => {}));
      response = await delivery;
    } catch (error) {
      console.error('Content delivery failed', error.message);
      response = textResponse(503, 'Content temporarily unavailable', { 'Retry-After': '60' });
    }
    // Refusals also incur Worker costs. Include them in top-file attribution,
    // while preserving actual funded charges and lease overhead on failures.
    sampleDownload(env, match[1], response.status, Boolean(payment.cacheHit),
      payment.analyticsPayer || (payment.payer === 'exhausted' ? 'anon' : payment.payer), payment.price, payment.newLease);
    response.headers.set('X-Budget', payment.payer || 'anon');
    if (response.status === 429 || response.status === 503) response = await linkAvailability(response, match[1], payment.reason);
    // Served counts wait for the next reservation, which writes its row anyway; only refusals
    // are flushed on their own (docs/cost-safety.md, Availability counts).
    if (!isInlineContent(match[1]) && countOutcome(env, match[1], { status: response.status, source: payment.source,
      reason: payment.reason, cacheHit: payment.cacheHit }) && response.status >= 400) scheduleFlush(env, match[1], ctx);
    return response;
  }
};
