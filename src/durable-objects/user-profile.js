/**
 * UserProfile Durable Object
 * Stores user profile data synced from Clerk authentication
 */

import { handleDownloadBudget, flushDownloadOutbox } from './download-budget.js';
import { stageContentPublished, deliverSiteEvents } from '../services/site-event-producer.js';
import { pruneDownloadLeases } from './download-leases.js';
import { COST_POLICY } from '../utils/cost-policy.js';
import { handleBackupRequest, registerForBackup, RESTORE_PATH } from '../utils/backup.js';
import { appendUpload, clearUploads, listUploads, migrateUploads, SORT_WINDOW } from './upload-history.js';
import { maintainPersonalAliases } from './personal-aliases.js';
import { JOINED } from './shared-aliases.js';
import { keyMethods } from './user-profile-keys.js';
import { oauthMethods } from './user-profile-oauth.js';
import { balanceMethods } from './user-profile-balance.js';
import { stepsMethods } from './user-profile-steps.js';
import { provenanceMethods } from './user-profile-provenance.js';
import { importsMethods } from './user-profile-imports.js';
import { circleRequired, circleRefusal } from '../utils/circle-binding.js';
import { devFund, funds, settleDue, tallyAccount } from './tally.js';
import { jsonResponse } from '../api/conventions.js';
import { dispatch } from './router.js';
import { USER_PROFILE_ROUTES } from './user-profile-routes.js';

export class UserProfile {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.profileQueue = Promise.resolve();
  }

  async fetch(request) {
    const operation = this.profileQueue.then(async () => {
      // Restore and account moves must meet the same serialized boundary as binding.
      if (new URL(request.url).pathname === RESTORE_PATH && request.method === 'POST' &&
        circleRequired((await this.state.storage.get('profile'))?.circle_binding)) return circleRefusal('circle_restore_locked', 409);
      const backupResponse = await handleBackupRequest(this.state, request);
      if (backupResponse) {
        if (request.method === 'POST' && backupResponse.ok) await this.state.storage.setAlarm?.(Date.now() + 1000);
        return backupResponse;
      }
      return this.handleRequest(request);
    });
    this.profileQueue = operation.catch(() => {});
    const response = await operation;
    await this.ensureBackupRegistration();
    return response;
  }

  /**
   * Name this object was created with, once its data identifies it
   */
  async backupName() {
    const profile = await this.state.storage.get('profile');
    return profile?.user_id;
  }

  /**
   * Register with the BackupIndex (once per object; see src/utils/backup.js)
   */
  async ensureBackupRegistration() {
    if (this.backupRegistered) return;
    const name = await this.backupName();
    if (!name) return;
    this.backupRegistered = await registerForBackup(this.state, this.env, 'USER_PROFILES', name);
  }

  async alarm() {
    try {
      const operation = this.profileQueue.then(async () => {
        const profile = await this.state.storage.get('profile');
        if (profile?.download_budget) await handleDownloadBudget(this, new Request('https://internal/download/budget'));
        let pendingAccounting = false;
        let maintenanceFailed = false;
        let aliasAlarm = null;
        try { aliasAlarm = await maintainPersonalAliases(this); }
        catch (error) { maintenanceFailed = true; console.error('Alias maintenance retry', error.message); }
        let eventsAlarm = null;
        try { eventsAlarm = await deliverSiteEvents(this); }
        catch (error) { maintenanceFailed = true; console.error('Site event delivery retry', error.message); }
        try { pendingAccounting = await flushDownloadOutbox(this); }
        catch (error) { maintenanceFailed = true; console.error('Download accounting retry', error.message); }
        // Settle what this user spent here with tally once a batch is due (./tally.js).
        let settleAlarm = null;
        try { settleAlarm = await settleDue(this); }
        catch (error) { maintenanceFailed = true; console.error('tally settlement retry', error.message); }
        const now = new Date();
        let receiptAlarm = null;
        try { receiptAlarm = await pruneDownloadLeases(this.state.storage, now.getTime()); }
        catch (error) { maintenanceFailed = true; console.error('Download receipt cleanup retry', error.message); }
        await this.state.storage.setAlarm(Math.min(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
          receiptAlarm || Infinity, pendingAccounting ? now.getTime() + 1000 : Infinity,
          aliasAlarm || Infinity, eventsAlarm || Infinity, settleAlarm || Infinity,
          maintenanceFailed ? now.getTime() + 60000 : Infinity));
      });
      this.profileQueue = operation.catch(() => {});
      await operation;
    }
    catch (error) {
      console.error('Download accounting retry', error.message);
      await this.state.storage.setAlarm(Date.now() + 60000);
    }
  }

  async handleRequest(request) {
    try {
      return await dispatch(USER_PROFILE_ROUTES, this, request);
    } catch (error) {
      return jsonResponse({
          error: 'Internal error',
          message: error.message
        }, 500);
    }
  }

  /** Count one inline upload against this hour's limit. */
  countInlineUpload() {
    return this.state.blockConcurrencyWhile(async () => {
      const hour = Math.floor(Date.now() / 3600000);
      const previous = await this.state.storage.get('inline-upload-window');
      const count = previous?.hour === hour ? previous.count : 0;
      if (count >= COST_POLICY.inlineUploadsPerHour) {
        return Response.json({ error: 'inline_upload_limit' }, { status: 429,
          headers: { 'Retry-After': String(3600 - Math.floor(Date.now() / 1000) % 3600) } });
      }
      await this.state.storage.put('inline-upload-window', { hour, count: count + 1 });
      return Response.json({ remaining: COST_POLICY.inlineUploadsPerHour - count - 1 });
    });
  }

  /**
   * Get user profile
   */
  async getProfile() {
    const profile = await this.state.storage.get('profile');

    if (!profile) {
      return jsonResponse({
          error: 'Profile not found'
        }, 404);
    }

    return jsonResponse(profile);
  }

  /**
   * Create new user profile
   */
  async createProfile(data) {
    const existingProfile = await this.state.storage.get('profile');

    if (existingProfile) {
      return jsonResponse({
          error: 'Profile already exists'
        }, 409);
    }

    const initialBalance = Number.isInteger(data.initial_balance_cents) && data.initial_balance_cents > 0
      ? data.initial_balance_cents
      : 0;

    const profile = {
      user_id: data.user_id,
      providers: data.providers || [],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      deleted_at: null,
      api_keys: [],
      upload_count: 0,
      total_deposited_cents: initialBalance,
      total_spent_cents: 0,
      supplier_ids: [],
      supplier_count: 0,
      default_retention_months: Number.isInteger(data.default_retention_months) ? data.default_retention_months : null,
      oauth_grants: [],
      oauth_refresh_tokens: []
    };

    await this.state.storage.put('profile', profile);
    // Local mode starts a new user with play money in the local tally (local-auth.js).
    const account = tallyAccount(profile, this.env);
    if (initialBalance && account && this.env.ENVIRONMENT === 'local') {
      const funded = await devFund(this.env, account, initialBalance, `start-${profile.user_id}`);
      if (!funded.ok) console.warn('Local starting balance not funded:', funded.error);
    }

    return jsonResponse({ ...profile, balance_cents: (await funds(this, profile)).balance_cents }, 201);
  }

  /**
   * Update user profile
   */
  async updateProfile(data) {
    const profile = await this.state.storage.get('profile');

    if (!profile) {
      return jsonResponse({
          error: 'Profile not found'
        }, 404);
    }

    // Update allowed fields
    if (data.providers) {
      profile.providers = data.providers;
    }

    if (data.default_retention_months !== undefined) {
      profile.default_retention_months = data.default_retention_months;
    }

    profile.updated_at = new Date().toISOString();

    await this.state.storage.put('profile', profile);

    return jsonResponse(profile);
  }

  /**
   * Delete user profile (soft delete)
   */
  async deleteProfile() {
    const profile = await this.state.storage.get('profile');

    if (!profile) {
      return jsonResponse({
          error: 'Profile not found'
        }, 404);
    }

    // Soft delete - mark as deleted but retain payment records
    profile.deleted_at = new Date().toISOString();
    profile.updated_at = new Date().toISOString();

    // Clear sensitive data but keep payment history
    profile.api_keys = [];
    delete profile.uploads;
    profile.upload_count = 0;
    await clearUploads(this.state.storage);

    const aliasKeys = (await Promise.all(['personal-alias:', JOINED].map(prefix => this.state.storage.list({ prefix })))).flatMap(rows => [...rows.keys()]);
    for (let i = 0; i < aliasKeys.length; i += 128) await this.state.storage.delete(aliasKeys.slice(i, i + 128));

    await this.state.storage.put('profile', profile);

    return jsonResponse({
        success: true,
        message: 'Profile deleted successfully'
      });
  }

  /**
   * Add an upload to user's history
   */
  async addUpload(data) {
    const profile = await this.state.storage.get('profile');

    if (!profile) {
      return jsonResponse({
          error: 'Profile not found'
        }, 404);
    }

    const upload = {
      content_hash: data.content_hash,
      app_id: data.app_id || null,
      grant_id: data.grant_id || null,
      uploaded_at: new Date().toISOString(),
      size_bytes: data.size_bytes,
      payment_id: data.payment_id || null,
      // A sync or living document publishing for an alias; its content.published event names it.
      ...(typeof data.alias === 'string' && data.alias ? { alias: data.alias.slice(0, 100) } : {})
    };

    profile.updated_at = new Date().toISOString();
    await appendUpload(this.state.storage, profile, upload);
    // Site events (DBA B11 J7): a failure here never fails the upload it reports.
    try { await stageContentPublished(this, upload); } catch (error) { console.error('Site event staging skipped', error.message); }

    return jsonResponse(upload, 201);
  }

  /**
   * Get user's upload history
   */
  async getUploads(url) {
    let profile = await this.state.storage.get('profile');
    if (!profile) return Response.json({ error: 'Profile not found' }, { status: 404 });
    profile = await migrateUploads(this.state.storage, profile);
    const limit = Math.max(1, Math.min(Number.parseInt(url.searchParams.get('limit') || '50', 10) || 50, SORT_WINDOW));
    const page = await listUploads(this.state.storage, { limit, cursor: url.searchParams.get('cursor'),
      oldest: url.searchParams.get('order') === 'oldest' });
    return Response.json({ ...page, total_count: profile.upload_count || 0 });
  }


  async getSettings() {
    const profile = await this.state.storage.get('profile');

    if (!profile) {
      return jsonResponse({ error: 'Profile not found' }, 404);
    }

    return jsonResponse({
      default_retention_months: profile.default_retention_months || null
    });
  }

  async updateSettings(data) {
    const profile = await this.state.storage.get('profile');

    if (!profile) {
      return jsonResponse({ error: 'Profile not found' }, 404);
    }

    const value = data.default_retention_months;
    if (!Number.isInteger(value) || value < 1 || value > COST_POLICY.maxRetentionMonths) {
      return jsonResponse({
        error: 'invalid_settings',
        message: 'default_retention_months must be an integer from 1 to 120'
      }, 400);
    }

    profile.default_retention_months = value;
    profile.updated_at = new Date().toISOString();
    await this.state.storage.put('profile', profile);

    return jsonResponse({
      default_retention_months: profile.default_retention_months
    });
  }

  nextMonthlyReset(fromDate = new Date()) {
    const next = new Date(fromDate);
    next.setMonth(next.getMonth() + 1);
    return next.toISOString();
  }

  /** Update `profile.supplier_ids` with `mutate` and persist the updated count. */
  async updateSuppliers(mutate) {
    const profile = await this.state.storage.get('profile');
    if (!profile) return jsonResponse({ error: 'Profile not found' }, 404);
    profile.supplier_ids ||= [];
    const error = mutate(profile);
    if (error) return error;
    profile.supplier_count = profile.supplier_ids.length;
    profile.updated_at = new Date().toISOString();
    await this.state.storage.put('profile', profile);
    return jsonResponse({ success: true, supplier_count: profile.supplier_count });
  }

  /**
   * Add supplier to user profile
   */
  addSupplier(data) {
    return this.updateSuppliers(profile => {
      if (profile.supplier_ids.includes(data.supplier_id)) {
        return jsonResponse({ error: 'Supplier already added' }, 409);
      }
      profile.supplier_ids.push(data.supplier_id);
      return null;
    });
  }

  /**
   * Remove supplier from user profile
   */
  removeSupplier(data) {
    return this.updateSuppliers(profile => {
      profile.supplier_ids = profile.supplier_ids.filter(id => id !== data.supplier_id);
      return null;
    });
  }
}

// Methods kept in sibling modules, installed so `this` and method names are unchanged.
Object.assign(UserProfile.prototype, keyMethods, oauthMethods, balanceMethods, stepsMethods, provenanceMethods, importsMethods);
