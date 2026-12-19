/**
 * Records a newly stored, already paid file: its ContentMetadata row, payment record, upload
 * history, platform stats and expiration index entry. Shared by single-request uploads
 * (content-upload.js) and uploads in parts (large-uploads.js).
 */
import { recordContentUpload, recordPayment } from '../utils/platform-stats.js';
import { undoDebit } from './content.js';
import { centsToMicrodollars } from '../utils/pricing.js';
import { repeated } from './upload-charge.js';

/**
 * @param {object} env Worker environment
 * @param {object} upload `{ cid, size_bytes, retention_months, cost_cents, content_type, user_id,
 *   spender, debit, app_id, grant_id, alias, inline }`; `debit` is the debit response body.
 * @param {object} userProfileStub The uploader's UserProfile stub
 * @param {object} contentMetadataStub The CID's ContentMetadata stub
 * @returns {Promise<{ metadata?: object, response?: Response }>} the new row, or a refusal to return
 */
export async function recordNewContent(env, upload, userProfileStub, contentMetadataStub) {
  const { cid, size_bytes, retention_months, cost_cents, user_id, spender, debit, inline } = upload;
  const contentType = upload.content_type || 'application/octet-stream';
  const transactionId = crypto.randomUUID();
  const metadataResponse = await repeated(() => contentMetadataStub.fetch(new Request('http://internal/content', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hash_256t: cid, size_bytes, uploader_id: user_id, retention_months,
      amount_cents: cost_cents, amount_microdollars: centsToMicrodollars(cost_cents), payment_id: transactionId, content_type: contentType })
  })));
  const refusal = metadataResponse.ok ? null : await metadataResponse.clone().json().catch(() => null);
  // A repeat finds the row its first try wrote before the answer was lost.
  const written = refusal?.content?.retention_payments?.[0]?.payment_id === transactionId ? refusal.content : null;
  if (!metadataResponse.ok && !written) {
    if (metadataResponse.status < 500) await undoDebit(userProfileStub, cost_cents, spender);
    return { response: metadataResponse };
  }
  const metadata = written || await metadataResponse.json();

  // The file is stored and paid for: a fault in the bookkeeping must not report it as unsaved,
  // which would invite paying for it again.
  const step = (name, work) => work().catch(error => console.error(`Upload bookkeeping failed: ${name}`, error.message));
  if (!inline && cost_cents > 0) {
    await step('payment', () => repeated(() => env.PAYMENT_RECORDS.get(env.PAYMENT_RECORDS.idFromName(user_id)).fetch(new Request('http://internal/transaction', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ transaction_id: transactionId, type: 'upload_payment', user_id, amount_cents: -cost_cents, amount_microdollars: -centsToMicrodollars(cost_cents),
        balance_before_cents: debit.balance_before_cents, balance_after_cents: debit.balance_after_cents,
        cid, retention_months })
    }))));
  }

  await step('history', () => userProfileStub.fetch(new Request('http://internal/uploads', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content_hash: cid, app_id: upload.app_id || null, grant_id: upload.grant_id || null,
      size_bytes, payment_id: transactionId, alias: upload.alias })
  })));

  await step('stats', async () => {
    await recordContentUpload(env, size_bytes, inline);
    if (!inline && cost_cents > 0) await recordPayment(env, 'upload_payment', cost_cents);
  });

  if (!inline && metadata.expires_at) {
    try {
      await env.EXPIRATION_INDEX.get(env.EXPIRATION_INDEX.idFromName('global')).fetch(new Request('http://internal/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ hash_256t: cid, expires_at: metadata.expires_at })
      }));
    } catch (error) {
      // Log error but don't fail the upload
      console.error('Failed to register with ExpirationIndex:', error);
    }
  }
  return { metadata };
}
