import { handleBackupRequest, registerForBackup } from '../utils/backup.js';

/**
 * Base class for Durable Objects that support snapshot backup/restore
 * (src/utils/backup.js) and optional per-instance registration in BackupIndex.
 */
export class BackedUpDurableObject {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    const backupResponse = await handleBackupRequest(this.state, request);
    if (backupResponse) return backupResponse;

    const response = await this.handleRequest(request);
    if (this.backupBinding) await this.ensureBackupRegistration();
    return response;
  }

  /**
   * Register with the BackupIndex once per object when a subclass sets
   * `backupBinding` and implements `backupName()`.
   */
  async ensureBackupRegistration() {
    if (this.backupRegistered) return;
    const name = await this.backupName();
    if (!name) return;
    this.backupRegistered = await registerForBackup(this.state, this.env, this.backupBinding, name);
  }
}
