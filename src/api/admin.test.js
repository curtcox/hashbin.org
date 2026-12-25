import { describe, expect, it } from 'vitest';
import { memoryState } from '../../test-utils/alias-fixture.js';
import { AuditLog } from '../durable-objects/audit-log.js';
import { InfrastructureCost } from '../durable-objects/infrastructure-cost.js';
import { PlatformStats } from '../durable-objects/platform-stats.js';
import { platformStats } from '../durable-objects/clients/platform-stats.js';
import { COST_POLICY } from '../utils/cost-policy.js';
import { handleExportData, handleGetProfitability, handleGetStats } from './admin.js';

function adminEnv() {
  const env = {};
  for (const [name, Class] of [['AUDIT_LOG', AuditLog], ['INFRASTRUCTURE_COST', InfrastructureCost], ['PLATFORM_STATS', PlatformStats]]) {
    const object = new Class(memoryState(), env);
    env[name] = { idFromName: id => id, get: () => object };
  }
  return env;
}
const get = path => new Request(`https://hashbin.test${path}`);

describe('admin statistics', () => {
  it('reports recorded revenue, and profitability from it', async () => {
    const env = adminEnv();
    await platformStats(env).recordPayment({ type: 'cid_extension', amount_cents: 200 });
    expect((await (await handleGetStats(get('/api/admin/stats'), env)).json()).financial).toEqual({ total_revenue_cents: 200 });
    for (const query of ['', `?period=${new Date().toISOString().slice(0, 7)}`]) {
      const profitability = await (await handleGetProfitability(get(`/api/admin/profitability${query}`), env)).json();
      expect(profitability.revenue_cents).toBe(200 * COST_POLICY.revenueKept);
    }
  });
});

describe('admin export', () => {
  it('exports the audit log, once a minute', async () => {
    const env = adminEnv();
    await handleGetStats(get('/api/admin/stats'), env);
    const first = await handleExportData(get('/api/admin/export?type=audit'), env);
    expect(first.status).toBe(200);
    expect(await first.text()).toContain('"view_stats"');
    const second = await handleExportData(get('/api/admin/export?type=audit'), env);
    expect(second.status).toBe(429);
    expect(Number(second.headers.get('Retry-After'))).toBeGreaterThan(0);
  });

  it.each(['transactions', 'users', 'content', ''])('refuses "%s", without using up the export slot', async type => {
    const env = adminEnv();
    expect((await handleExportData(get(`/api/admin/export?type=${type}`), env)).status).toBe(400);
    expect((await handleExportData(get('/api/admin/export?type=audit'), env)).status).toBe(200);
  });
});
