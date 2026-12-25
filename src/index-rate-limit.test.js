import { describe, expect, it } from 'vitest';
import worker from './index.js';

const env = { ENVIRONMENT: 'local' };
const get = path => worker.fetch(new Request(`https://hashbin.test${path}`, { headers: { 'cf-connecting-ip': '203.0.113.77' } }), env, {});

describe('the anonymous rate limit', () => {
  it('never refuses /api/config, without which a page takes a signed-in user for signed out', async () => {
    let last;
    for (let i = 0; i < 101; i++) last = await get('/api/no-such-route');
    expect(last.status).toBe(429);

    const config = await get('/api/config');
    expect(config.status).toBe(200);
    expect(await config.json()).toMatchObject({ authMode: 'local' });
  });
});
