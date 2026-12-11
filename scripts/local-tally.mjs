#!/usr/bin/env node
/**
 * A play-money tally for local development and CI: the unit tests' in-memory tally
 * (test-utils/fake-tally.js) served over HTTP, so local Workers can charge users without a
 * ../tally checkout. Everything is forgotten when it stops. Listens on 127.0.0.1 only.
 *
 *   node scripts/local-tally.mjs [--port 8790]
 *
 * It accepts the key in wrangler.local.toml (TALLY_KEY).
 */
import { createServer } from 'node:http';
import { fakeTally } from '../test-utils/fake-tally.js';

const flag = process.argv.indexOf('--port');
const port = flag > 0 ? Number(process.argv[flag + 1]) : 8790;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Usage: node scripts/local-tally.mjs [--port 8790]');
  process.exit(2);
}

const tally = fakeTally();

const server = createServer(async (incoming, outgoing) => {
  try {
    if (incoming.url === '/health') {
      outgoing.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
      return;
    }
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const bodyless = ['GET', 'HEAD'].includes(incoming.method);
    const response = await tally.fetch(new Request(`http://127.0.0.1:${port}${incoming.url}`, {
      method: incoming.method, headers: incoming.headers, ...(bodyless ? {} : { body: Buffer.concat(chunks) })
    }));
    outgoing.writeHead(response.status, { 'Content-Type': 'application/json' }).end(await response.text());
  } catch (error) {
    console.error('local tally:', error);
    if (!outgoing.headersSent) outgoing.writeHead(500, { 'Content-Type': 'application/json' });
    outgoing.end('{"error":"local tally failed"}');
  }
});

server.on('error', error => { console.error(`Local tally could not start: ${error.message}`); process.exit(1); });
server.listen(port, '127.0.0.1', () => console.log(`Local tally (play money) on http://127.0.0.1:${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(0));
