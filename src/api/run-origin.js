import { authenticate, requireAuth } from '../auth/middleware.js';
import { adminActorId } from '../auth/admin.js';
import { runRunOriginCostMonitor } from '../services/cost-monitor.js';
import { logAuditEntry } from './admin.js';
import { applicationRegistry } from '../durable-objects/clients/application-registry.js';

export async function handleDeveloperRun(request, env, appId) {
  const auth = await authenticate(request, env);
  const error = requireAuth(auth);
  if (error) return error;
  if (request.method === 'GET') return applicationRegistry(env).getAppRun(appId, auth.user.userId);
  let body;
  try { body = await request.json(); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
  return applicationRegistry(env).putAppRun(appId, { status: body?.status, allow_local: body?.allow_local, owner_user_id: auth.user.userId });
}

// The route dispatcher requires admin:takedown before invoking this handler.
export async function handleAdminRun(request, env, appId, action) {
  let body;
  try { body = await request.json(); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
  return applicationRegistry(env).postAppRunAction(appId, action, { reason: body?.reason, actor: adminActorId(request) });
}

// Bootstrap/recover real safety evidence without waiting for the next UTC hour.
// This never overrides a latched monthly cap or changes a manual brake.
export async function handleRefreshRunCost(request, env) {
  if (!env.RUN_DOMAIN) return Response.json({ error: 'Hosted run domain is not configured' }, { status: 503 });
  try {
    const report = await runRunOriginCostMonitor(env);
    await logAuditEntry(env, { actor_type: 'admin', actor_id: adminActorId(request), action: 'refresh_run_cost',
      resource_type: 'infrastructure_cost', resource_id: 'global', metadata: { period: report.period, requests: report.requests } });
    return Response.json(report);
  } catch (error) {
    return Response.json({ error: 'Run cost refresh failed', message: error.message }, { status: 503 });
  }
}
