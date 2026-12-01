/**
 * Balance API Handlers
 * Endpoints for managing user account balance
 */

import { authenticate } from '../auth/middleware.js';

/**
 * GET /api/balance
 * Get current user's balance
 */
export async function handleGetBalance(request, env) {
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
    const userId = authResult.user.userId;
    const id = env.USER_PROFILES.idFromName(userId);
    const stub = env.USER_PROFILES.get(id);
    
    // If profile doesn't exist yet, create it (handles first login)
    if (authResult.user.profileExists === false) {
      await stub.fetch(
        new Request('http://internal/profile', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            user_id: userId,
            providers: []
          })
        })
      );
    }
    
    const response = await stub.fetch(new Request('http://internal/balance'));
    return response;
  } catch (error) {
    return new Response(
      JSON.stringify({
        error: 'Internal error',
        message: error.message
      }),
      {
        status: 500,
        headers: { 'content-type': 'application/json' }
      }
    );
  }
}

/**
 * GET /api/balance/history
 * Get transaction history for current user
 */
export async function handleGetBalanceHistory(request, env) {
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
    const limit = url.searchParams.get('limit') || '20';
    // `cursor` (opaque, devicebasedauth.org spec/conventions.md J8) is the next offset; offset stays an alias.
    const offset = url.searchParams.get('cursor') || url.searchParams.get('offset') || '0';
    const type = url.searchParams.get('type');

    const userId = authResult.user.userId;
    const id = env.PAYMENT_RECORDS.idFromName(userId);
    const stub = env.PAYMENT_RECORDS.get(id);
    
    const queryParams = new URLSearchParams({ limit, offset });
    if (type) queryParams.set('type', type);
    
    const response = await stub.fetch(
      new Request(`http://internal/transactions?${queryParams.toString()}`)
    );
    if (!response.ok) return response;
    const page = await response.json();
    const next = (page.offset || 0) + (page.transactions?.length || 0);
    return Response.json({ ...page, next_cursor: page.transactions?.length && next < page.total ? String(next) : null });
  } catch (error) {
    return new Response(
      JSON.stringify({
        error: 'Internal error',
        message: error.message
      }),
      {
        status: 500,
        headers: { 'content-type': 'application/json' }
      }
    );
  }
}
