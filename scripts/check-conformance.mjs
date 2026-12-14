#!/usr/bin/env node
/**
 * Runs the protocol vectors in spec/vectors against a local HashBin (npm run dev:local).
 * Identities sign in with the local-mode `LocalDev` header; another implementation supplies its
 * own adapter to spec/run-vectors.mjs.
 *
 *   node scripts/check-conformance.mjs [vector-id-substring]
 */
import { readVectors, runVector } from '../spec/run-vectors.mjs';
import { generate256tHash } from '../src/utils/hash256t.js';

const origin = process.env.BASE_URL || 'http://127.0.0.1:8787';
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname)) {
  throw new Error('Conformance vectors spend money and sign in with LocalDev: run them against a local Worker');
}
const filter = process.argv[2];
// A fresh client address per run keeps the vectors clear of earlier runs' rate limits.
const clientIp = `2001:db8::${Date.now().toString(16).slice(-4)}:${Math.floor(Math.random() * 0xffff).toString(16)}`;
const adapter = {
  origin,
  headers: identity => ({ Authorization: `LocalDev ${identity}`, 'CF-Connecting-IP': clientIp }),
  cid: bytes => generate256tHash(bytes)
};

let failed = 0;
const vectors = readVectors().filter(v => !filter || v.id.includes(filter));
for (const vector of vectors) {
  const failures = await runVector(vector, adapter);
  if (failures.length) {
    failed++;
    console.log(`FAIL ${vector.suite} ${vector.id}\n  ${failures.join('\n  ')}`);
  } else console.log(`ok   ${vector.suite} ${vector.id}`);
}
console.log(`${vectors.length - failed}/${vectors.length} conformance vectors passed`);
process.exit(failed ? 1 : 0);
