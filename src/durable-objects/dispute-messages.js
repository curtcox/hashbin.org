/**
 * Dispute message threads (task B1, Decision #19): the uploader and the reporter of a disputed
 * file can write to each other without either learning the other's address or account. One
 * thread per dispute, kept in its DisputeRecord; the owner reads any thread from the admin API.
 *
 * Owner decisions 2026-12-14: in-app notices only until there is an email provider; the uploader
 * pays per message (SKU `dispute_message`), the reporter writes free; at most 2,000 characters a
 * message and 20 messages per side; a closed dispute's thread is read-only; no paid moderation.
 * Intimate-image reports and alias reports have no thread: messages there could be used to
 * pressure or identify the person who reported.
 */
// Reports of intimate images published without consent (TAKE IT DOWN Act, 47 U.S.C. § 223a).
// They block the content at once, never expire, and must be decided within 48 hours.
export const NCII_CLAIM_TYPE = 'ncii';

export const MESSAGE_MAX_CHARS = 2000;
export const MESSAGES_PER_PARTY = 20;
export const PARTIES = ['uploader', 'reporter'];

/** Why `dispute` can have no thread, or null when it can. */
export function threadUnavailable(dispute) {
  if (!dispute || dispute.target_type === 'alias' || String(dispute.cid).startsWith('@')) return 'MESSAGING_UNAVAILABLE';
  if (dispute.claim_type === NCII_CLAIM_TYPE) return 'MESSAGING_UNAVAILABLE';
  return null;
}

const emptyThread = () => ({ messages: [], read: { uploader: 0, reporter: 0 } });
const sentBy = (thread, party) => thread.messages.filter(m => m.from === party).length;

/**
 * Check a message `party` wants to send on `dispute`, without storing it.
 * @returns {string|null} An error code, or null when it may be sent
 */
export function sendRefusal(dispute, thread, party, text) {
  const unavailable = threadUnavailable(dispute);
  if (unavailable) return unavailable;
  if (!PARTIES.includes(party)) return 'INVALID_PARTY';
  if (String(dispute.status).startsWith('closed_')) return 'DISPUTE_CLOSED';
  if (typeof text !== 'string' || !text.trim()) return 'MESSAGE_REQUIRED';
  if (text.length > MESSAGE_MAX_CHARS) return 'MESSAGE_TOO_LONG';
  if (sentBy(thread || emptyThread(), party) >= MESSAGES_PER_PARTY) return 'MESSAGE_LIMIT_REACHED';
  return null;
}

/** `thread` with `party`'s message added (call sendRefusal first). */
export function appendMessage(thread, party, text, now = Date.now()) {
  const base = thread || emptyThread();
  const seq = (base.messages.at(-1)?.seq || 0) + 1;
  const message = { seq, from: party, text: text.trim(), at: new Date(now).toISOString() };
  // The sender has read everything up to their own message
  return { ...base, messages: [...base.messages, message], read: { ...base.read, [party]: seq } };
}

/** `thread` as `party` sees it (admin sees it without marking anything read). */
export function threadView(dispute, thread, party) {
  const base = thread || emptyThread();
  const last = base.read?.[party] || 0;
  return {
    dispute_id: dispute.dispute_id, cid: dispute.cid, status: dispute.status,
    open: !String(dispute.status).startsWith('closed_'),
    messages: base.messages,
    unread: party === 'admin' ? 0 : base.messages.filter(m => m.seq > last && m.from !== party).length,
    remaining: Object.fromEntries(PARTIES.map(p => [p, MESSAGES_PER_PARTY - sentBy(base, p)])),
    limits: { max_chars: MESSAGE_MAX_CHARS, per_party: MESSAGES_PER_PARTY }
  };
}

/** `thread` with everything marked read for `party`. */
export function markRead(thread, party) {
  const base = thread || emptyThread();
  return { ...base, read: { ...base.read, [party]: base.messages.at(-1)?.seq || 0 } };
}
