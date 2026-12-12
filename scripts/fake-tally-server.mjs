/** Loopback-only adapter for the existing in-memory tally fixture; no production credentials. */
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { fakeTally } from '../test-utils/fake-tally.js';

/** Start a disposable ledger; port zero selects an available port. */
export function startFakeTally(port = 0) {
  const tally = fakeTally();
  const server = createServer(async (req, res) => {
    try {
      if (req.url === '/health') { res.writeHead(200); res.end('{"ok":true,"fake":true}'); return; }
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      const response = await tally.fetch(new Request(`http://127.0.0.1${req.url}`, {
        method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined
      }));
      res.writeHead(response.status, { 'Content-Type': 'application/json' });
      res.end(await response.text());
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' }); res.end('{"error":"Bad request","code":"bad_request"}');
    }
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve({ port: server.address().port, close: () => server.close() })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ledger = await startFakeTally(Number(process.argv[2] || 8791));
  console.log(`fake tally on http://127.0.0.1:${ledger.port}`);
}
