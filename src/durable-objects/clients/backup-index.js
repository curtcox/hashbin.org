/**
 * Client for the BACKUP_INDEX Durable Object (src/durable-objects/backup-index.js).
 */
import { doGet, doPost, stub } from './rpc.js';

/**
 * Return a typed RPC client for the global BackupIndex Durable Object.
 * @param {object} env - Worker environment bindings
 */
export function backupIndex(env) {
  const target = stub(env.BACKUP_INDEX, 'global');
  return {
    register: data => doPost(target, '/register', data),
    count: () => doGet(target, '/count'),
    startSnapshot: data => doPost(target, '/snapshot/start', data),
    getSnapshotStatus: () => doGet(target, '/snapshot/status'),
  };
}
