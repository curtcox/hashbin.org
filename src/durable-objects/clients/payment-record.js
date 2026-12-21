/**
 * Client for the PAYMENT_RECORDS Durable Object (src/durable-objects/payment-record.js).
 */
import { doGet, doPost, stub, withQuery } from './rpc.js';

/**
 * Return a typed RPC client for a user's PaymentRecord Durable Object.
 * @param {object} env - Worker environment bindings
 * @param {string} userId - HashBin user ID
 */
export function paymentRecord(env, userId) {
  const target = stub(env.PAYMENT_RECORDS, userId);
  return {
    recordTransaction: (data, options) => doPost(target, '/transaction', data, options),
    getTransaction: transactionId => doGet(target, `/transaction/${encodeURIComponent(transactionId)}`),
    listTransactions: query => doGet(target, withQuery('/transactions', query)),
    getPaidContent: query => doGet(target, withQuery('/paid-content', query)),
    getDbaSummary: () => doGet(target, '/dba/summary'),
    sessionExists: sessionId => doGet(target, withQuery('/session/exists', { session_id: sessionId })),
  };
}
