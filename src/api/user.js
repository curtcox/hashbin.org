/**
 * User API Handlers
 * Endpoints for user-specific data (uploads, profile, etc.)
 */

import { authenticate } from '../auth/middleware.js';
import { isInlineContent } from '../utils/hash256t.js';

/**
 * GET /api/user/uploads
 * Get user's upload history with full metadata
 */
export async function handleGetUserUploads(request, env) {
  const authResult = await authenticate(request, env);
  
  if (!authResult.authenticated) {
    return new Response(
      JSON.stringify({
        error: 'Unauthorized',
        message: 'Authentication required'
      }),
      {
        status: 401,
        headers: { 'content-type': 'application/json' }
      }
    );
  }

  try {
    const url = new URL(request.url);
    const limit = Math.max(1, Math.min(Number.parseInt(url.searchParams.get('limit') || '50', 10) || 50, 100));
    const cursor = url.searchParams.get('cursor');
    const sort = url.searchParams.get('sort') || 'uploaded_at_desc';
    const stub = env.USER_PROFILES.get(env.USER_PROFILES.idFromName(authResult.user.userId));
    const fetchPage = async (pageLimit, pageCursor, order) => {
      const query = new URLSearchParams({ limit: String(pageLimit), ...(pageCursor ? { cursor: pageCursor } : {}), ...(order ? { order } : {}) });
      const response = await stub.fetch(new Request(`http://internal/uploads?${query}`));
      if (!response.ok) throw Object.assign(new Error('Upload history unavailable'), { response });
      return response.json();
    };

    let page, nextCursor, sortedOver, totalCount;
    if (sort === 'uploaded_at_desc' || sort === 'uploaded_at_asc') {
      // Paged in the profile, so each request reads and looks up only its own page.
      const history = await fetchPage(limit, cursor, sort === 'uploaded_at_asc' ? 'oldest' : null);
      page = await Promise.all(history.uploads.map(upload => enrichUpload(env, upload)));
      nextCursor = history.cursor;
      totalCount = history.total_count;
    } else {
      // Other orders need each file's metadata, so they sort only the newest SORT_WINDOW uploads.
      const history = await fetchPage(SORT_WINDOW, null, null);
      const all = sortUploads(await Promise.all(history.uploads.map(upload => enrichUpload(env, upload))), sort);
      const start = Math.max(0, Number.parseInt(cursor || '0', 10) || 0);
      page = all.slice(start, start + limit);
      nextCursor = start + limit < all.length ? String(start + limit) : null;
      sortedOver = history.uploads.length;
      totalCount = history.total_count;
    }

    // Deleted or unreadable uploads are left out of the page.
    const uploads = page.filter(u => !u.deleted && !u.error);
    return Response.json({
      uploads,
      total_count: totalCount,
      has_more: nextCursor !== null,
      cursor: nextCursor,
      ...(sortedOver !== undefined ? { sorted_over: sortedOver } : {})
    });
  } catch (error) {
    if (error.response) return error.response;
    console.error('Failed to get user uploads:', error);
    return new Response(
      JSON.stringify({
        error: 'Failed to get uploads',
        message: error.message
      }),
      {
        status: 500,
        headers: { 'content-type': 'application/json' }
      }
    );
  }
}

// Sorts other than by upload time consider at most this many of the newest uploads.
const SORT_WINDOW = 200;

/** One upload with its content metadata and rate-limit status (two DO requests at most). */
async function enrichUpload(env, upload) {
  const cid = upload.content_hash;
  const base = { cid, size_bytes: upload.size_bytes, uploaded_at: upload.uploaded_at, created_at: upload.uploaded_at,
    expires_at: null, is_inline: isInlineContent(cid), rate_limit_status: null, download_count: 0 };
  try {
    const stub = env.CONTENT_METADATA.get(env.CONTENT_METADATA.idFromName(cid));
    const contentResponse = await stub.fetch(new Request('http://internal/content'));
    // Content may have been deleted or expired
    if (!contentResponse.ok) return { ...base, deleted: true };
    const content = await contentResponse.json();
    let rateLimitStatus = null;
    if (!isInlineContent(cid)) {
      const rateLimitResponse = await stub.fetch(new Request('http://internal/rate-limit'));
      if (rateLimitResponse.ok) rateLimitStatus = await rateLimitResponse.json();
    }
    return { ...base, size_bytes: content.size_bytes, expires_at: content.expires_at,
      rate_limit_status: rateLimitStatus, download_count: content.download_count || 0 };
  } catch (error) {
    console.error(`Error enriching upload ${cid}:`, error);
    return { ...base, error: true };
  }
}

/**
 * Sort uploads based on specified criteria
 */
function sortUploads(uploads, sortType) {
  const sorted = [...uploads];
  
  switch (sortType) {
    case 'uploaded_at_desc':
      sorted.sort((a, b) => new Date(b.uploaded_at) - new Date(a.uploaded_at));
      break;
    case 'uploaded_at_asc':
      sorted.sort((a, b) => new Date(a.uploaded_at) - new Date(b.uploaded_at));
      break;
    case 'expires_at_asc':
      sorted.sort((a, b) => {
        if (!a.expires_at) return 1;
        if (!b.expires_at) return -1;
        return new Date(a.expires_at) - new Date(b.expires_at);
      });
      break;
    case 'size_desc':
      sorted.sort((a, b) => b.size_bytes - a.size_bytes);
      break;
    default:
      // Default to uploaded_at_desc
      sorted.sort((a, b) => new Date(b.uploaded_at) - new Date(a.uploaded_at));
  }
  
  return sorted;
}
