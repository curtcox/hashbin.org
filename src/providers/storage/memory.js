/**
 * An ObjectStore (./index.js) held in memory: a second implementation of the storage interface,
 * so that the interface stays something other than "whatever R2 does". Tests use it; a self-hosted
 * instance could adapt the same shape to a filesystem or another object store.
 */

const toBytes = async value => {
  if (typeof value === 'string') return new TextEncoder().encode(value);
  if (value instanceof ReadableStream) return new Uint8Array(await new Response(value).arrayBuffer());
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();
  return new Uint8Array(value).slice();
};

function stored(bytes, httpMetadata, range) {
  const part = range ? bytes.slice(range.offset, range.length === undefined ? undefined : range.offset + range.length) : bytes;
  return {
    size: bytes.byteLength,
    httpMetadata,
    ...(range ? { range: { offset: range.offset, length: part.byteLength } } : {}),
    get body() { return new Response(part).body; },
    arrayBuffer: async () => part.slice().buffer,
    text: async () => new TextDecoder().decode(part),
    json: async () => JSON.parse(new TextDecoder().decode(part))
  };
}

/**
 * A new, empty in-memory store.
 * @returns {import('./index.js').ObjectStore & {keys: () => string[]}}
 */
export function memoryObjectStore() {
  const objects = new Map();
  const uploads = new Map();
  return {
    async get(key, options = {}) {
      const object = objects.get(key);
      return object ? stored(object.bytes, object.httpMetadata, options.range) : null;
    },
    async head(key) {
      const object = objects.get(key);
      return object ? { size: object.bytes.byteLength, httpMetadata: object.httpMetadata } : null;
    },
    async put(key, value, options = {}) {
      objects.set(key, { bytes: await toBytes(value), httpMetadata: options.httpMetadata ?? {} });
      return { key, size: objects.get(key).bytes.byteLength };
    },
    async delete(keys) {
      for (const key of [keys].flat()) objects.delete(key);
    },
    async list({ prefix = '', cursor, delimiter, limit = 1000 } = {}) {
      const keys = [...objects.keys()].filter(k => k.startsWith(prefix)).sort();
      const prefixes = new Set();
      const matched = [];
      for (const key of keys) {
        const rest = key.slice(prefix.length);
        const cut = delimiter ? rest.indexOf(delimiter) : -1;
        if (cut >= 0) prefixes.add(prefix + rest.slice(0, cut + delimiter.length));
        else matched.push(key);
      }
      const start = cursor ? Number(cursor) : 0;
      const page = matched.slice(start, start + limit);
      const truncated = start + limit < matched.length;
      return {
        objects: page.map(key => ({ key, size: objects.get(key).bytes.byteLength })),
        truncated,
        ...(truncated ? { cursor: String(start + limit) } : {}),
        delimitedPrefixes: [...prefixes].sort()
      };
    },
    // R2's multipart shape: parts are held apart until complete() joins them under the key.
    async createMultipartUpload(key, options = {}) {
      const uploadId = crypto.randomUUID();
      uploads.set(uploadId, { key, parts: new Map(), httpMetadata: options.httpMetadata ?? {} });
      return this.resumeMultipartUpload(key, uploadId);
    },
    resumeMultipartUpload(key, uploadId) {
      const open = () => {
        const upload = uploads.get(uploadId);
        if (!upload || upload.key !== key) throw new Error('The specified multipart upload does not exist');
        return upload;
      };
      return {
        key, uploadId,
        async uploadPart(partNumber, value) {
          const etag = crypto.randomUUID();
          open().parts.set(partNumber, { etag, bytes: await toBytes(value) });
          return { partNumber, etag };
        },
        async abort() { uploads.delete(uploadId); },
        async complete(parts) {
          const upload = open();
          const chosen = parts.map(({ partNumber, etag }) => {
            const part = upload.parts.get(partNumber);
            if (!part || part.etag !== etag) throw new Error('One or more of the specified parts could not be found');
            return part.bytes;
          });
          const bytes = new Uint8Array(chosen.reduce((n, part) => n + part.byteLength, 0));
          chosen.reduce((offset, part) => { bytes.set(part, offset); return offset + part.byteLength; }, 0);
          objects.set(key, { bytes, httpMetadata: upload.httpMetadata });
          uploads.delete(uploadId);
          return { key, size: bytes.byteLength };
        }
      };
    },
    keys: () => [...objects.keys()]
  };
}
