import { describe, expect, it } from 'vitest';
import { DISPUTE_MESSAGE_MICRODOLLARS, handleAdminDisputeMessages, handleDisputeNotices, handleReporterMessages, handleUploaderMessages } from './dispute-messages.js';
import { DisputeRecord } from '../durable-objects/dispute-record.js';
import { handleDisputeNotices as profileNotices } from '../durable-objects/user-profile-disputes.js';
import { MESSAGES_PER_PARTY } from '../durable-objects/dispute-messages.js';

function memoryState() {
  const map = new Map();
  return { storage: { get: async k => map.get(k), put: async (k, v) => map.set(k, v), delete: async k => map.delete(k) } };
}

const CID = 'text-cid-0001';
const EVIDENCE = 'This page harasses me by name and should come down today, please.';

/** A real DisputeRecord, an uploader profile that records charges and keeps notices. */
async function setup({ claim_type = 'harassment', failSend = false } = {}) {
  const record = new DisputeRecord(memoryState(), {});
  const profileOwner = { state: memoryState() };
  const charges = [], refunds = [];
  let refuseNextSend = failSend;
  const env = {
    DISPUTE_RECORD: { idFromName: n => n, get: () => ({ fetch: async request => {
      if (refuseNextSend && new URL(request.url).pathname === '/messages' && (await request.clone().json()).action === 'send') {
        refuseNextSend = false;
        return Response.json({ error: 'MESSAGE_LIMIT_REACHED' }, { status: 409 });
      }
      return record.fetch(request);
    } }) },
    CONTENT_METADATA: { idFromName: n => n, get: () => ({ fetch: async () => Response.json({ uploader_id: 'user_up', content_type: 'text/plain' }) }) },
    USER_PROFILES: { idFromName: n => n, get: () => ({ fetch: async request => {
      const path = new URL(request.url).pathname;
      if (path === '/balance/debit') { charges.push(await request.json()); return Response.json({ ok: true }); }
      if (path === '/balance/deposit') { refunds.push(await request.json()); return Response.json({ ok: true }); }
      return profileNotices(profileOwner, request);
    } }) }
  };
  const body = { cid: CID, claim_type, evidence: EVIDENCE, contact: { type: 'email', value: 'r@example.com' } };
  if (claim_type === 'ncii') body.ncii = { signature: 'Pat Doe', good_faith: true, depicted_person: 'self' };
  const filed = await (await record.fetch(new Request('http://internal/dispute', { method: 'POST', body: JSON.stringify(body) }))).json();
  return { env, record, charges, refunds, disputeId: filed.dispute?.dispute_id, token: filed.appeal_token, filed };
}

const asUploader = (userId, method = 'GET', body) => {
  const request = new Request('https://hashbin.test/x', { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  request.user = { userId };
  request.auth = { type: 'session', user: { userId } };
  return request;
};
const reporter = (env, body) => handleReporterMessages(new Request('https://hashbin.test/api/disputes/messages', { method: 'POST', body: JSON.stringify(body) }), env);
const notices = async env => (await handleDisputeNotices(asUploader('user_up'), env)).json();

describe('dispute messages', () => {
  it('lets the reporter write free, notifies the uploader, and charges the uploader per message', async () => {
    const { env, charges, disputeId, token } = await setup();
    expect(token).toBeTruthy();
    const sent = await reporter(env, { cid: CID, dispute_id: disputeId, appeal_token: token, text: 'Please take my name out.' });
    expect(sent.status).toBe(201);
    expect(await notices(env)).toMatchObject({ unread: 1, threads: [{ cid: CID, dispute_id: disputeId, unread: 1 }] });

    let view = await (await handleUploaderMessages(asUploader('user_up'), env, CID, disputeId)).json();
    expect(view).toMatchObject({ unread: 1, open: true, remaining: { uploader: MESSAGES_PER_PARTY, reporter: MESSAGES_PER_PARTY - 1 } });
    expect(view.messages).toEqual([expect.objectContaining({ seq: 1, from: 'reporter', text: 'Please take my name out.' })]);
    expect(await notices(env)).toMatchObject({ unread: 0, threads: [] });
    view = await (await handleUploaderMessages(asUploader('user_up'), env, CID, disputeId)).json();
    expect(view.unread).toBe(0);

    const reply = await handleUploaderMessages(asUploader('user_up', 'POST', { text: '  Done, I edited it.  ' }), env, CID, disputeId);
    expect(reply.status).toBe(201);
    expect(await reply.json()).toMatchObject({ cost_microdollars: DISPUTE_MESSAGE_MICRODOLLARS, messages: [{}, { seq: 2, from: 'uploader', text: 'Done, I edited it.' }] });
    expect(charges).toEqual([expect.objectContaining({ amount_microdollars: DISPUTE_MESSAGE_MICRODOLLARS, request_id: expect.stringContaining(disputeId) })]);
    expect(DISPUTE_MESSAGE_MICRODOLLARS).toBeGreaterThan(0);

    const seen = await (await reporter(env, { cid: CID, dispute_id: disputeId, appeal_token: token })).json();
    expect(seen.unread).toBe(1);
    const admin = await (await handleAdminDisputeMessages(new Request(`https://hashbin.test/x?dispute_id=${disputeId}`), env, CID)).json();
    expect(admin.messages).toHaveLength(2);
  });

  it('refuses strangers, bad tokens, empty, long and over-limit messages before charging', async () => {
    const { env, charges, disputeId, token } = await setup();
    expect((await handleUploaderMessages(asUploader('someone'), env, CID, disputeId)).status).toBe(403);
    expect((await reporter(env, { cid: CID, dispute_id: disputeId, appeal_token: 'wrong' })).status).toBe(403);
    expect((await handleUploaderMessages(asUploader('user_up', 'POST', { text: '' }), env, CID, disputeId)).status).toBe(400);
    expect((await handleUploaderMessages(asUploader('user_up', 'POST', { text: 'x'.repeat(2001) }), env, CID, disputeId)).status).toBe(400);
    for (let i = 0; i < MESSAGES_PER_PARTY; i++) {
      expect((await reporter(env, { cid: CID, dispute_id: disputeId, appeal_token: token, text: `note ${i}` })).status).toBe(201);
    }
    const over = await reporter(env, { cid: CID, dispute_id: disputeId, appeal_token: token, text: 'one more' });
    expect(over.status).toBe(409);
    expect((await over.json()).error).toBe('MESSAGE_LIMIT_REACHED');
    expect(charges).toHaveLength(0);
  });

  it('refunds a message refused after it was charged', async () => {
    const { env, charges, refunds, disputeId } = await setup({ failSend: true });
    const response = await handleUploaderMessages(asUploader('user_up', 'POST', { text: 'Hello' }), env, CID, disputeId);
    expect(response.status).toBe(409);
    expect(charges).toHaveLength(1);
    expect(refunds).toEqual([expect.objectContaining({ amount_microdollars: DISPUTE_MESSAGE_MICRODOLLARS })]);
  });

  it('keeps a closed dispute\'s thread readable but closed', async () => {
    const { env, record, disputeId, token } = await setup();
    await reporter(env, { cid: CID, dispute_id: disputeId, appeal_token: token, text: 'First.' });
    await record.fetch(new Request('http://internal/dispute', { method: 'PATCH', body: JSON.stringify({ status: 'closed_denied' }) }));
    const view = await (await reporter(env, { cid: CID, dispute_id: disputeId, appeal_token: token })).json();
    expect(view).toMatchObject({ open: false, messages: [{ text: 'First.' }] });
    const late = await reporter(env, { cid: CID, dispute_id: disputeId, appeal_token: token, text: 'Again.' });
    expect((await late.json()).error).toBe('DISPUTE_CLOSED');
  });

  it('has no thread for intimate-image reports', async () => {
    const { env, filed } = await setup({ claim_type: 'ncii' });
    expect(filed.dispute).toBeTruthy();
    const response = await handleUploaderMessages(asUploader('user_up'), env, CID, filed.dispute.dispute_id);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe('MESSAGING_UNAVAILABLE');
  });
});
