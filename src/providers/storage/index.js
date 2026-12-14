/**
 * Object storage: the bytes of stored content, its tombstones, and backups. HashBin's code reaches
 * storage only through contentStore() and backupStore(), never a binding, so moving off Cloudflare
 * R2 means changing this module alone (PRINCIPLES.md §3.3.2). memory.js is a second
 * implementation of the same interface.
 *
 * @typedef {object} StoredObject
 * @property {ReadableStream} body The bytes (or the requested range of them)
 * @property {number} size Size of the whole object in bytes
 * @property {{offset: number, length: number}} [range] The part returned, when a range was asked for
 * @property {{contentType?: string}} [httpMetadata] Metadata given to put()
 * @property {() => Promise<ArrayBuffer>} arrayBuffer
 * @property {() => Promise<string>} text
 * @property {() => Promise<any>} json
 *
 * @typedef {object} ObjectStore
 * @property {(key: string, options?: {range?: {offset: number, length?: number}}) => Promise<StoredObject|null>} get
 * @property {(key: string) => Promise<{size: number}|null>} head Whether the key exists, without its bytes
 * @property {(key: string, value: string|ArrayBuffer|ArrayBufferView|ReadableStream, options?: {httpMetadata?: {contentType?: string}}) => Promise<unknown>} put
 * @property {(keys: string|string[]) => Promise<void>} delete
 * @property {(options?: {prefix?: string, cursor?: string, delimiter?: string, limit?: number}) => Promise<{objects: {key: string, size: number}[], truncated: boolean, cursor?: string, delimitedPrefixes?: string[]}>} list
 * @property {(key: string, options?: {httpMetadata?: {contentType?: string}}) => Promise<object>} createMultipartUpload Starts
 *   an upload in parts (B6): `{key, uploadId, uploadPart(n, value), complete(parts), abort()}`, R2's shape
 * @property {(key: string, uploadId: string) => object} resumeMultipartUpload The same upload, from another request
 */

/**
 * Where uploaded content lives, keyed by CID, with `{cid}.deleted`, `{cid}.disputed` and
 * `{cid}.meta` markers beside it. An R2 binding already has this interface.
 * @param {object} env Worker environment
 * @returns {ObjectStore}
 */
export function contentStore(env) {
  return env.CONTENT_BUCKET;
}

/**
 * Where backup snapshots are written (`snapshots/{run}/…`).
 * @param {object} env Worker environment
 * @returns {ObjectStore}
 */
export function backupStore(env) {
  return env.BACKUP_BUCKET;
}

/** The stores /health reports on, by the name operators configure. */
export function storageBindings(env) {
  return [
    { name: 'CONTENT_BUCKET', binding: contentStore(env) },
    { name: 'BACKUP_BUCKET', binding: backupStore(env) }
  ];
}
