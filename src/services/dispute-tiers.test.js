import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/content-deletion.js', () => ({ handleDeleteContent: vi.fn(async () => Response.json({ success: true })) }));

import { handleDeleteContent } from '../api/content-deletion.js';
import { REVIEW_PATH } from './dispute-review.js';
import { MODERATION_PATH } from './dispute-triage.js';
import { finalizeDisputeDecisions, limitDecision, PENDING_RETRY_MS, tierOneDecision } from './dispute-tiers.js';
import { handleCreateDispute, handleGetContentDisputes } from '../api/disputes.js';
import { handleReporterAppeal, handleUploaderAppeal } from '../api/dispute-appeals.js';
import { DisputeRecord } from '../durable-objects/dispute-record.js';
import { DisputeIndex } from '../durable-objects/dispute-index.js';
import { APPEAL_WINDOW_DAYS } from '../durable-objects/dispute-decisions.js';

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

function memoryState() {
  const map = new Map();
  return { storage: {
    get: async k => map.get(k), put: async (k, v) => map.set(k, v),
    delete: async k => (Array.isArray(k) ? k.forEach(x => map.delete(x)) : map.delete(k)),
    list: async ({ prefix = '', end } = {}) => new Map([...map].filter(([k]) => k.startsWith(prefix) && (!end || k < end)))
  } };
}

const CID = 'text-cid-0001';

/** A text upload, real DisputeRecord and DisputeIndex, and captured side effects. */
function setup({ text = 'Some words about a named person.', contentType = 'text/plain', paidCents = 3, env: extra = {} } = {}) {
  const record = new DisputeRecord(memoryState(), {});
  const index = new DisputeIndex(memoryState(), {});
  const alerts = [], logs = [], availability = [], markers = [];
  const env = {
    DBA_MODERATION_KEY: 'dba_test_key', DBA_ISSUER: 'https://dba.test',
    DISPUTE_INDEX: { idFromName: n => n, get: () => ({ fetch: request => index.fetch(request) }) },
    DISPUTE_RECORD: { idFromName: n => n, get: () => ({ fetch: request => record.fetch(request) }) },
    CONTENT_METADATA: { idFromName: n => n, get: () => ({ fetch: async request => {
      if (new URL(request.url).pathname === '/content') {
        return Response.json({ content_type: contentType, size_bytes: text.length, uploader_id: 'user_up', retention_payments: [{ amount_cents: paidCents }] });
      }
      availability.push((await request.json()).disputed);
      return Response.json({ ok: true });
    } }) },
    CONTENT_BUCKET: {
      put: async key => markers.push(`put ${key}`), delete: async key => markers.push(`delete ${key}`),
      get: async (_cid, options) => ({ arrayBuffer: async () => new TextEncoder().encode(text).slice(0, options?.range?.length).buffer })
    },
    ALERT_STORE: { idFromName: n => n, get: () => ({ fetch: async request => { alerts.push(await request.json()); return Response.json({ ok: true }); } }) },
    ADMIN_ACTION_LOG: { idFromName: n => n, get: () => ({ fetch: async request => {
      if (new URL(request.url).pathname === '/repeat-infringers') return Response.json({ infringers: [] });
      logs.push(await request.json());
      return Response.json({ ok: true });
    } }) },
    ...extra
  };
  return { env, record, index, alerts, logs, availability, markers };
}

/** DBA answers: moderation finds nothing; the model calls record_decision with `decision`. */
function stubDba(decision) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    if (url.endsWith(MODERATION_PATH)) return Response.json({ model: 'omni', refused: [], threshold: 0.8 });
    if (decision instanceof Response) return decision;
    return Response.json({ model: 'claude-haiku-5-5', content: [{ type: 'tool_use', name: 'record_decision', input: decision }] });
  }));
  return calls;
}

function withPending(request) {
  const pending = [];
  request.waitUntil = p => pending.push(p);
  return { request, settle: () => Promise.all(pending) };
}

async function file(env, claim_type = 'harassment') {
  const { request, settle } = withPending(new Request('https://hashbin.test/api/disputes', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' },
    body: JSON.stringify({ cid: CID, claim_type, evidence: 'This page harasses me by name and should come down today.', contact: { type: 'email', value: 'r@example.com' } })
  }));
  const response = await handleCreateDispute(request, env);
  await settle();
  return response.json();
}

const active = async record => (await record.fetch(new Request('http://internal/dispute'))).json();

async function reporterAppeal(env, body) {
  const { request, settle } = withPending(new Request('https://hashbin.test/api/disputes/appeal', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.10' }, body: JSON.stringify(body)
  }));
  const response = await handleReporterAppeal(request, env);
  await settle();
  return response;
}

async function uploaderAppeal(env, userId, body) {
  const { request, settle } = withPending(new Request(`https://hashbin.test/api/content/${CID}/disputes/appeal`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  }));
  request.user = { userId };
  const response = await handleUploaderAppeal(request, env, CID);
  await settle();
  return response;
}

describe('tier 1 rules and limits', () => {
  const dispute = { dispute_id: 'd2', claim_type: 'copyright' };
  it('upholds on a child-safety flag, an earlier upheld dispute, or a repeat infringer', () => {
    expect(tierOneDecision({ dispute, triage: { screened: true, refused: ['sexual/minors'] } }).rule).toBe('child_safety_flag');
    expect(tierOneDecision({ dispute, history: [{ dispute_id: 'd1', claim_type: 'copyright', status: 'closed_deleted' }] }).rule).toBe('previously_upheld');
    expect(tierOneDecision({ dispute, repeatInfringer: true }).rule).toBe('repeat_infringer');
    expect(tierOneDecision({ dispute: { ...dispute, claim_type: 'other' }, repeatInfringer: true }).decision).toBe('escalate');
  });
  it('never denies copyright or intimate-image claims and needs the confidence floor', () => {
    expect(limitDecision(dispute, { decision: 'deny', confidence: 0.99, reason: 'x' }, 0.7).decision).toBe('escalate');
    expect(limitDecision({ claim_type: 'ncii' }, { decision: 'deny', confidence: 0.99, reason: 'x' }, 0.7).decision).toBe('escalate');
    expect(limitDecision({ claim_type: 'other' }, { decision: 'deny', confidence: 0.69, reason: 'x' }, 0.7).decision).toBe('escalate');
    expect(limitDecision({ claim_type: 'other' }, { decision: 'deny', confidence: 0.7, reason: 'x' }, 0.7).decision).toBe('deny');
  });
});

describe('tiered dispute decisions', () => {
  it('lets the model deny, serves the content again, and lets the reporter appeal once to the owner', async () => {
    const { env, record, alerts, logs, availability, markers } = setup();
    const calls = stubDba({ decision: 'deny', confidence: 0.9, reason: 'Criticism, not harassment.' });
    const filed = await file(env);
    expect(filed.appeal_token).toMatch(/^[A-Za-z0-9_-]{32}$/);

    const review = calls.find(c => c.url === `https://dba.test${REVIEW_PATH}`);
    expect(review.body).toMatchObject({ model: 'claude-haiku-5-5', tool_choice: { type: 'tool', name: 'record_decision' } });
    expect(review.body.messages[0].content).toContain('<content>Some words about a named person.</content>');

    let dispute = await active(record);
    expect(dispute).toMatchObject({ status: 'denied', tier: 2 });
    expect(dispute.decisions.map(d => [d.tier, d.by, d.decision])).toEqual([[1, 'rules', 'escalate'], [2, 'model', 'deny']]);
    expect(availability.at(-1)).toBe(false);
    expect(markers.at(-1)).toBe(`delete ${CID}.disputed`);
    expect(logs.map(l => l.action_type)).toEqual(['dispute_tier_decision', 'dispute_tier_decision']);
    expect(alerts).toHaveLength(0);

    const shown = await (await handleGetContentDisputes(new Request('https://hashbin.test/x'), env, CID, null)).json();
    expect(shown.disputes[0].reporter_appeal_hash).toBeUndefined();
    expect(shown.disputes[0].decisions[1].reason).toBe('Criticism, not harassment.');

    expect((await reporterAppeal(env, { cid: CID, dispute_id: filed.dispute.dispute_id, appeal_token: 'wrong' })).status).toBe(403);
    expect((await uploaderAppeal(env, 'user_up', { dispute_id: filed.dispute.dispute_id })).status).toBe(403);
    const appealed = await reporterAppeal(env, { cid: CID, dispute_id: filed.dispute.dispute_id, appeal_token: filed.appeal_token, reason: 'It names me.' });
    expect(await appealed.json()).toMatchObject({ status: 'open', tier: 3 });
    dispute = await active(record);
    expect(dispute.decisions[1]).toMatchObject({ appealed_by: 'reporter', appeal_reason: 'It names me.' });
    expect(availability.at(-1)).toBe(true);
    expect(alerts).toEqual([expect.objectContaining({ type: 'dispute_escalated', metadata: { cid: CID, dispute_id: dispute.dispute_id } })]);
    expect((await reporterAppeal(env, { cid: CID, dispute_id: dispute.dispute_id, appeal_token: filed.appeal_token })).status).toBe(409);
  });

  it('lets the model uphold, and only the uploader may appeal that', async () => {
    const { env, record, alerts } = setup();
    stubDba({ decision: 'uphold', confidence: 0.85, reason: 'Targets a private person.' });
    const filed = await file(env);
    expect(await active(record)).toMatchObject({ status: 'upheld', tier: 2 });
    expect((await uploaderAppeal(env, 'someone_else', { dispute_id: filed.dispute.dispute_id })).status).toBe(403);
    expect((await reporterAppeal(env, { cid: CID, dispute_id: filed.dispute.dispute_id, appeal_token: filed.appeal_token })).status).toBe(403);
    expect((await uploaderAppeal(env, 'user_up', { dispute_id: filed.dispute.dispute_id, reason: 'Satire.' })).status).toBe(200);
    expect(await active(record)).toMatchObject({ status: 'open', tier: 3 });
    expect(alerts).toHaveLength(1);
  });

  it('sends the owner what automation may not decide', async () => {
    const cases = [
      [{}, 'copyright', { decision: 'deny', confidence: 0.99, reason: 'Fair use.' }],
      [{}, 'harassment', { decision: 'uphold', confidence: 0.5, reason: 'Unsure.' }],
      [{}, 'harassment', Response.json({ code: 'no_payer' }, { status: 402 })],
      [{ paidCents: 5000 }, 'harassment', { decision: 'uphold', confidence: 0.99, reason: 'x' }],
      [{ contentType: 'image/png' }, 'harassment', { decision: 'uphold', confidence: 0.99, reason: 'x' }]
    ];
    for (const [options, claim, answer] of cases) {
      const { env, record, alerts } = setup(options);
      stubDba(answer);
      await file(env, claim);
      expect(await active(record)).toMatchObject({ status: 'open', tier: 3 });
      expect(alerts.map(a => a.type)).toEqual(['dispute_escalated']);
    }
  });

  it('stops calling the model after the daily budget', async () => {
    const { env, record } = setup({ env: { DISPUTE_REVIEW_DAILY_LIMIT: '1' } });
    const calls = stubDba({ decision: 'uphold', confidence: 0.9, reason: 'x' });
    await file(env);
    await record.fetch(new Request('http://internal/dispute', { method: 'PATCH', body: JSON.stringify({ status: 'closed_denied' }) }));
    await record.state.storage.put('dispute_history', []);
    await file(env);
    expect(calls.filter(c => c.url.endsWith(REVIEW_PATH))).toHaveLength(1);
    expect((await active(record)).decisions.at(-1).rule).toBe('review_budget');
  });

  it('does nothing when switched off', async () => {
    const { env, record } = setup({ env: { DISPUTE_AUTOMATION: 'off' } });
    stubDba({ decision: 'uphold', confidence: 0.9, reason: 'x' });
    await file(env);
    expect(await active(record)).toMatchObject({ status: 'open', tier: 1, decisions: [] });
  });
});

describe('finalizing decisions', () => {
  const later = () => Date.now() + (APPEAL_WINDOW_DAYS * 86_400_000) + 1000;

  it('takes upheld content down and closes denied disputes after the appeal window', async () => {
    const upheld = setup();
    stubDba({ decision: 'uphold', confidence: 0.9, reason: 'Doxxing.' });
    await file(upheld.env);
    expect(await finalizeDisputeDecisions(upheld.env)).toMatchObject({ removed: 0, closed: 0 });
    expect(await finalizeDisputeDecisions(upheld.env, later())).toMatchObject({ removed: 1 });
    const takedown = handleDeleteContent.mock.calls[0];
    expect(takedown[2]).toBe(CID);
    expect(takedown[0].isAdmin).toBe(true);
    expect((await takedown[0].json()).reason).toContain('Doxxing.');

    const denied = setup();
    stubDba({ decision: 'deny', confidence: 0.9, reason: 'Opinion.' });
    await file(denied.env);
    expect(await finalizeDisputeDecisions(denied.env, later())).toMatchObject({ closed: 1 });
    const history = (await (await denied.record.fetch(new Request('http://internal/history'))).json()).disputes;
    expect(history[0]).toMatchObject({ status: 'closed_denied', resolved_by: 'dispute-automation' });
    const listed = await (await denied.index.fetch(new Request('http://internal/list'))).json();
    expect(listed.disputes).toHaveLength(0);
  });

  it('runs again a dispute whose review never finished', async () => {
    const { env, record } = setup();
    stubDba({ decision: 'deny', confidence: 0.9, reason: 'Opinion.' });
    await file(env, 'harassment');
    // As if the Worker stopped before tier 2 answered
    const stuck = { ...(await active(record)), status: 'open', tier: 2, decisions: [], final_after: null };
    await record.state.storage.put('active_dispute', stuck);
    expect(await finalizeDisputeDecisions(env, Date.now() + 1000)).toMatchObject({ retried: 0 });
    expect(await finalizeDisputeDecisions(env, Date.parse(stuck.updated_at) + PENDING_RETRY_MS)).toMatchObject({ retried: 1 });
    expect(await active(record)).toMatchObject({ status: 'denied', tier: 2 });
  });
});
