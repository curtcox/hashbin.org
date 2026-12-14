/**
 * Content routes of the API route table (src/api-routes.js spreads them into API_ROUTES; the
 * same access rules apply). Kept apart to hold api-routes.js under the source size limit.
 */
import { PUBLIC, SESSION } from './auth/scopes.js';
import { handleGetContent, handleCheckContentExists, handleExtendContent } from './api/content.js';
import { handleUploadContent } from './api/content-upload.js';
import { handleUploadOperation } from './api/upload-operation.js';
import { handlePurchaseRateLimit, handleGetRateLimit } from './api/rate-limit.js';
import { handleGetAvailability } from './api/content-availability.js';
import { handleGetCIDSuppliers } from './api/suppliers.js';
import { handleGetContentDisputes } from './api/disputes.js';
import { handleUploaderAppeal } from './api/dispute-appeals.js';
import { handleUploaderMessages } from './api/dispute-messages.js';
import { handleDeleteContent } from './api/content-deletion.js';
import { handleLargeUpload } from './api/large-uploads.js';

export const CONTENT_ROUTES = [
  { method: 'POST', path: '/api/content', access: 'content:write', handler: handleUploadContent, billable: true },
  { method: 'POST', path: /^\/api\/content\/([^/]+)\/operations\/([^/]+)$/, access: 'content:write', handler: handleUploadOperation, billable: true },
  { method: 'GET', path: /^\/api\/content\/([^/]+)\/operations\/([^/]+)$/, access: 'uploads:read', handler: handleUploadOperation },
  { method: 'POST', path: /^\/api\/content\/([^/]+)\/upload$/, access: 'content:write', handler: (request, env, m) => handleUploadContent(request, env, null, m[1]), billable: true },
  // Uploads in parts (B6): open, then parts/{n}, then complete or abort.
  { method: 'POST', path: /^\/api\/uploads$/, access: 'content:write', handler: handleLargeUpload },
  { method: 'POST', path: /^\/api\/uploads\/([^/]+)\/(parts\/[0-9]+|complete|abort)$/, access: 'content:write', handler: handleLargeUpload, billable: true },
  { method: 'POST', path: '/api/content/rate-limit/purchase', access: 'ratelimit:purchase', handler: handlePurchaseRateLimit, billable: true },
  { method: 'GET', path: /^\/api\/content\/([^/]+)\/exists$/, access: PUBLIC, handler: (request, env, m) => handleCheckContentExists(request, env, m[1]) },
  { method: 'GET', path: /^\/api\/content\/([^/]+)\/rate-limit$/, access: PUBLIC, handler: (request, env, m) => handleGetRateLimit(request, env, m[1]) },
  { method: 'GET', path: /^\/api\/content\/([^/]+)\/availability$/, access: PUBLIC, handler: (request, env, m) => handleGetAvailability(request, env, m[1]) },
  { method: 'GET', path: /^\/api\/content\/([^/]+)\/disputes$/, access: PUBLIC, handler: (request, env, m) => handleGetContentDisputes(request, env, m[1], request.user?.userId || null) },
  { method: 'POST', path: /^\/api\/content\/([^/]+)\/disputes\/appeal$/, access: SESSION, handler: (request, env, m) => handleUploaderAppeal(request, env, m[1]) },
  // Dispute messages (B1): the uploader reads free and pays per message sent
  { method: 'GET', path: /^\/api\/content\/([^/]+)\/disputes\/(disp_[A-Za-z0-9-]+)\/messages$/, access: SESSION, handler: (request, env, m) => handleUploaderMessages(request, env, m[1], m[2]) },
  { method: 'POST', path: /^\/api\/content\/([^/]+)\/disputes\/(disp_[A-Za-z0-9-]+)\/messages$/, access: SESSION, handler: (request, env, m) => handleUploaderMessages(request, env, m[1], m[2]), billable: true },
  { method: 'GET', path: /^\/api\/content\/([^/]+)\/suppliers$/, access: PUBLIC, handler: (request, env, m) => handleGetCIDSuppliers(request, env, m[1]) },
  { method: 'GET', path: /^\/api\/content\/([^/]+)$/, access: PUBLIC, handler: (request, env, m) => handleGetContent(request, env, m[1]) },
  { method: 'POST', path: /^\/api\/content\/([^/]+)\/extend$/, access: 'content:extend', handler: (request, env, m) => handleExtendContent(request, env, m[1]), billable: true },
  { method: 'DELETE', path: /^\/api\/content\/([^/]+)$/, access: ['content:delete', 'admin:takedown'], handler: (request, env, m) => handleDeleteContent(request, env, m[1]) },
];
