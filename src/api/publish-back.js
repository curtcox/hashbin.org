/**
 * Publish back (DBA STATUS B17 VX12; GH5, MS13, GO12): report content you published on HashBin
 * back to where its source lives, through devicebasedauth.org's proxy with the vendor import
 * source's credential, so every write is checked against what you approved, metered and
 * revocable on devicebasedauth.org.
 *
 *   POST /api/imports/<vendor>/publish-back  { cid, target }  1 cent (plus devicebasedauth.org's proxy calls)
 *
 * Targets (the source must have been set up with `publish` resources covering them):
 * - github `{ repository_id, sha, as: "status" | "deployment", context?, environment?, description? }`:
 *   a successful commit status linking to the content, or a Deployment of `sha` with a successful
 *   deployment status whose environment URL is the content.
 * - microsoft `{ drive_id, path }`: the content uploaded to that path of a OneDrive or SharePoint
 *   drive (replacing a file already there).
 * - google `{ file_id }`: the content as a new revision of an existing Drive file; or
 *   `{ folder_id, name }`: a new Drive file in that folder (a multipart upload whose metadata
 *   devicebasedauth.org checks against the `folder:` grant).
 */
import { authenticate } from '../auth/middleware.js';
import { dbaIssuer } from '../auth/dba.js';
import { buildContentUrl } from '../utils/content-domain.js';
import { extractInlineContent, isInlineContent } from '../utils/hash256t.js';
import { StepError, signedFetch } from '../services/step-keys.js';
import { PUBLISH_BACK, charge, getConfig, guarded, usable, vendorOf } from './imports.js';
import { PRICE_MICRODOLLARS } from '../pricing/skus.js';
import { contentStore } from '../providers/storage/index.js';

// Generated price in µ$ (src/pricing/skus.js).
export const PUBLISH_BACK_PRICE_MICRODOLLARS = PRICE_MICRODOLLARS.publish_back;
const MAX_BYTES = 10 * 1024 * 1024;

const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const bad = message => { throw new StepError(400, 'invalid_target', message); };
const text = (v, max) => typeof v === 'string' && v.length >= 1 && v.length <= max && ![...v].some(c => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);

/** The vendor proxy calls for `target`, or a 400. Each call is `{ method, path, body?, contentType? }`; `bytes` stands for the content. */
export function publishPlan(vendor, target, url) {
  if (!target || typeof target !== 'object' || Array.isArray(target)) bad('Send { "cid": …, "target": { … } } (docs/imports.md)');
  if (vendor === 'github') {
    if (!/^\d{1,20}$/.test(target.repository_id ?? '')) bad('target.repository_id must be the repository’s numeric id');
    if (!/^[0-9a-f]{40}$/.test(target.sha ?? '')) bad('target.sha must be a full commit SHA');
    if (target.description !== undefined && !text(target.description, 140)) bad('target.description is 1–140 characters');
    const repo = `repositories/${target.repository_id}`;
    const description = target.description ?? 'Published on HashBin';
    if (target.as === 'status') {
      if (target.context !== undefined && !text(target.context, 100)) bad('target.context is 1–100 characters');
      return [{ method: 'POST', path: `${repo}/statuses/${target.sha}`, body: { state: 'success', target_url: url, context: target.context ?? 'hashbin', description } }];
    }
    if (target.as === 'deployment') {
      if (target.environment !== undefined && !/^[A-Za-z0-9._ -]{1,255}$/.test(target.environment)) bad('target.environment is 1–255 letters, digits, spaces, dots, dashes or underscores');
      const environment = target.environment ?? 'hashbin';
      return [
        { method: 'POST', path: `${repo}/deployments`, body: { ref: target.sha, environment, auto_merge: false, required_contexts: [], description } },
        { method: 'POST', path: id => `${repo}/deployments/${id}/statuses`, body: { state: 'success', environment_url: url, environment, description } }
      ];
    }
    return bad('target.as must be "status" or "deployment"');
  }
  if (vendor === 'microsoft') {
    if (!/^[A-Za-z0-9!._-]{1,200}$/.test(target.drive_id ?? '')) bad('target.drive_id is missing or malformed');
    const path = target.path;
    if (!(typeof path === 'string' && /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/.test(path) && path.length <= 255 && !path.split('/').some(p => p === '.' || p === '..'))) bad('target.path is a drive path such as pages/report.html (letters, digits, dots, dashes, underscores)');
    return [{ method: 'PUT', path: `drives/${target.drive_id}/root:/${path}:/content`, body: 'bytes' }];
  }
  if (target.folder_id !== undefined) {
    if (!/^[A-Za-z0-9_-]{10,200}$/.test(target.folder_id)) bad('target.folder_id is missing or malformed');
    if (!text(target.name, 255)) bad('target.name is the new file’s name, 1–255 characters');
    return [{ method: 'POST', path: 'upload/drive/v3/files?uploadType=multipart', body: 'multipart', metadata: { name: target.name, parents: [target.folder_id] } }];
  }
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(target.file_id ?? '')) bad('target.file_id or target.folder_id is missing or malformed');
  return [{ method: 'PATCH', path: `upload/drive/v3/files/${target.file_id}?uploadType=media`, body: 'bytes' }];
}

async function contentOf(env, cid, userId) {
  const response = await env.CONTENT_METADATA.get(env.CONTENT_METADATA.idFromName(cid)).fetch(new Request('http://internal/content'));
  if (!response.ok) throw new StepError(404, 'content_not_found', 'No such content');
  const metadata = await response.json();
  if (metadata.uploader_id !== userId) throw new StepError(403, 'not_publisher', 'Only the content’s publisher can publish it back');
  return { contentType: String(metadata.content_type || 'application/octet-stream'), size: metadata.size_bytes ?? 0 };
}

/**
 * A Drive multipart upload: the JSON metadata part, then the content. The boundary never occurs in
 * the content, so devicebasedauth.org's strict parse and Drive read the same two parts.
 */
export function multipartUpload(metadata, bytes, contentType) {
  const latin = new TextDecoder('windows-1252').decode(bytes);
  let boundary;
  do boundary = `hashbin_${[...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('')}`; while (latin.includes(boundary));
  const enc = new TextEncoder();
  const parts = [enc.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`), bytes, enc.encode(`\r\n--${boundary}--`)];
  const body = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) { body.set(p, at); at += p.byteLength; }
  return { body, contentType: `multipart/related; boundary=${boundary}` };
}

async function bytesOf(env, cid) {
  if (isInlineContent(cid)) return extractInlineContent(cid);
  const object = await contentStore(env).get(cid);
  if (!object) throw new StepError(404, 'content_not_found', 'The content is not stored');
  return new Uint8Array(await object.arrayBuffer());
}

/** What the vendor answered, kept short: ids and links only. */
function summary(vendor, answers) {
  const last = answers.at(-1) ?? {};
  if (vendor === 'github') return answers.length === 2 ? { deployment_id: answers[0].id, deployment_status_id: last.id } : { status_id: last.id };
  if (vendor === 'microsoft') return { item_id: last.id, web_url: last.webUrl, etag: last.eTag };
  return { file_id: last.id };
}

export const handlePublishBack = guarded(async (request, env, vendor) => {
  const auth = await authenticate(request, env);
  vendorOf(vendor);
  const userId = auth.user.userId;
  const body = await request.json().catch(() => null);
  const cid = body?.cid;
  if (!text(cid, 4096)) throw new StepError(400, 'invalid_cid', 'cid must name content you published');
  const content = await contentOf(env, cid, userId);
  const url = buildContentUrl(env, cid, null, request);
  const plan = publishPlan(vendor, body.target, url);
  const sendsBytes = plan.some(c => c.body === 'bytes' || c.body === 'multipart');
  if (sendsBytes && content.size > MAX_BYTES) throw new StepError(413, 'too_large', 'Content over 10 MB cannot be published back');
  const found = await usable(env, userId, vendor, await getConfig(env, userId, vendor));
  if (!found.record) throw new StepError(409, found.reason, `The ${vendor} import source is not active: set it up and approve it on devicebasedauth.org (PUT /api/imports/${vendor})`);
  if (!found.record.settings.publish?.length) throw new StepError(409, 'publish_not_set_up', `The ${vendor} import source has no publish resources: set it up again with publish (PUT /api/imports/${vendor}; ${PUBLISH_BACK[vendor].example})`);
  const fee = await charge(env, auth, PUBLISH_BACK_PRICE_MICRODOLLARS, `publish-back:${vendor}:${crypto.randomUUID()}`);
  const bytes = sendsBytes ? await bytesOf(env, cid) : null;
  const answers = []; let dbaCost = 0;
  for (const step of plan) {
    const path = typeof step.path === 'function' ? step.path(answers.at(-1)?.id) : step.path;
    const to = `${dbaIssuer(env)}/api/v1/${vendor}/proxy/${path}`;
    const upload = step.body === 'multipart' ? multipartUpload({ ...step.metadata, mimeType: content.contentType.split(';')[0].trim() }, bytes, content.contentType) : null;
    const response = upload ? await signedFetch(env, found.secret, step.method, to, upload.body, 25000, upload.contentType)
      : step.body === 'bytes' ? await signedFetch(env, found.secret, step.method, to, bytes, 25000, content.contentType)
        : await signedFetch(env, found.secret, step.method, to, JSON.stringify(step.body));
    dbaCost += Number(response.headers.get('dba-cost-microdollars') || 0) || 0;
    const answer = await response.json().catch(() => ({}));
    if (!response.ok) {
      const code = typeof answer?.code === 'string' ? answer.code.slice(0, 64) : `dba_${response.status}`;
      throw new StepError(response.status >= 500 ? 502 : response.status === 402 ? 402 : response.status === 429 ? 429 : response.status === 403 ? 403 : 400, code,
        String(answer?.error || answer?.message || `devicebasedauth.org refused the ${vendor} call`).slice(0, 300), { completed_calls: answers.length, cost_cents: fee });
    }
    answers.push(answer);
  }
  return json({ published: true, vendor, cid, url, ...summary(vendor, answers), cost_cents: fee, dba_cost_microdollars: dbaCost });
});
