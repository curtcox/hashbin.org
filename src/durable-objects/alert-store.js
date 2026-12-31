import { BackedUpDurableObject } from './base.js';
import { jsonResponse } from '../api/conventions.js';
import { dispatch, withBody } from './router.js';
import { alertRequest } from '../services/alert-webhook.js';

const PRIORITIES = { critical: 5, warning: 4 };

/**
 * Push a new alert to the operator's webhook (ALERT_WEBHOOK_URL), if configured.
 * The body works with Slack (`text`) and Discord (`content`) incoming webhooks and
 * also carries the structured alert for anything else; a SubEtha topic gets plain text. Never throws.
 * @returns {Promise<boolean>} True if the webhook accepted it
 */
export async function deliverAlert(env, alert) {
  if (!env?.ALERT_WEBHOOK_URL) return false;
  const summary = `[HashBin ${String(alert.severity).toUpperCase()}] ${alert.title}: ${alert.message}`;
  try {
    const [url, init] = alertRequest(env.ALERT_WEBHOOK_URL, {
      title: `HashBin: ${alert.title}`, text: alert.message, priority: PRIORITIES[alert.severity] ?? 3,
      json: { text: summary, content: summary.slice(0, 2000), alert }
    });
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(5000) });
    if (!response.ok) console.error(`Alert webhook returned HTTP ${response.status}`);
    return response.ok;
  } catch (error) {
    console.error('Alert webhook delivery failed:', error);
    return false;
  }
}

/**
 * AlertStore Durable Object
 * Stores and manages system alerts with deduplication
 */

const ALERT_STORE_ROUTES = [
  ['POST', '/create', withBody((store, data) => store.createAlert(data))],
  ['GET', '/list', (store, { query }) => store.listAlerts(query)],
  ['POST', /^\/acknowledge\/([^/]*)/, withBody((store, data, { params }) => store.acknowledgeAlert(params[0], data))],
  ['POST', /^\/resolve\/([^/]*)/, (store, { params }) => store.resolveAlert(params[0])],
];

export class AlertStore extends BackedUpDurableObject {
  async handleRequest(request) {
    try {
      return await dispatch(ALERT_STORE_ROUTES, this, request);
    } catch (error) {
      console.error('AlertStore error:', error);
      return jsonResponse({ error: error.message }, 500);
    }
  }

  /**
   * Create a new alert with deduplication
   */
  async createAlert(body) {
    const { type, severity, title, message, metadata = {} } = body;

    if (!type || !severity || !title || !message) {
      return jsonResponse({ error: 'Missing required fields' }, 400);
    }

    // Check for duplicate unresolved alerts of the same type
    const alerts = await this.state.storage.list({ prefix: 'alert_' });
    for (const alert of alerts.values()) {
      if (alert.type === type && !alert.resolved_at) {
        // Check if this is within cooldown period (1 hour)
        const hoursSinceCreation = (Date.now() - new Date(alert.created_at).getTime()) / (1000 * 60 * 60);
        if (hoursSinceCreation < 1) {
          // Duplicate alert within cooldown, don't create new one
          return jsonResponse({ alert, duplicate: true });
        }
      }
    }

    // Create new alert
    const alertId = `alert_${Date.now()}_${Math.random().toString(36).substring(7)}`;
    const alert = {
      id: alertId,
      type,
      severity,
      title,
      message,
      metadata,
      created_at: new Date().toISOString(),
      acknowledged_at: null,
      acknowledged_by: null,
      resolved_at: null
    };

    await this.state.storage.put(alertId, alert);
    const delivered = await deliverAlert(this.env, alert);

    return jsonResponse({ alert, duplicate: false, delivered }, 201);
  }

  /**
   * List alerts with optional filtering
   */
  async listAlerts(searchParams) {
    const severity = searchParams.get('severity');
    const status = searchParams.get('status'); // 'active', 'acknowledged', 'resolved'
    const limit = parseInt(searchParams.get('limit') || '100');

    const alerts = await this.state.storage.list({ prefix: 'alert_' });
    let alertList = Array.from(alerts.values());

    // Filter by severity
    if (severity) {
      alertList = alertList.filter(a => a.severity === severity);
    }

    // Filter by status
    if (status === 'active') {
      alertList = alertList.filter(a => !a.acknowledged_at && !a.resolved_at);
    } else if (status === 'acknowledged') {
      alertList = alertList.filter(a => a.acknowledged_at && !a.resolved_at);
    } else if (status === 'resolved') {
      alertList = alertList.filter(a => a.resolved_at);
    }

    // Sort by creation date (newest first)
    alertList.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    // Apply limit
    alertList = alertList.slice(0, limit);

    return jsonResponse({ alerts: alertList, count: alertList.length });
  }

  /**
   * Acknowledge an alert
   */
  async acknowledgeAlert(alertId, body) {
    const { acknowledged_by } = body;

    if (!acknowledged_by) {
      return jsonResponse({ error: 'acknowledged_by required' }, 400);
    }

    const alert = await this.state.storage.get(alertId);
    if (!alert) {
      return jsonResponse({ error: 'Alert not found' }, 404);
    }

    alert.acknowledged_at = new Date().toISOString();
    alert.acknowledged_by = acknowledged_by;
    await this.state.storage.put(alertId, alert);

    return jsonResponse({ alert });
  }

  /**
   * Resolve an alert (auto-resolution for health alerts)
   */
  async resolveAlert(alertId) {
    const alert = await this.state.storage.get(alertId);
    if (!alert) {
      return jsonResponse({ error: 'Alert not found' }, 404);
    }

    alert.resolved_at = new Date().toISOString();
    await this.state.storage.put(alertId, alert);

    return jsonResponse({ alert });
  }
}
