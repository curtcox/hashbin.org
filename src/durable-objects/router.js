/**
 * Routing for Durable Objects' internal requests (sent by the clients in ./clients/).
 *
 * A route is `[method, path, handler]`. `path` is an exact pathname or a RegExp whose groups become
 * `params`; the first route that matches answers, so put exact paths before patterns that cover them.
 * `handler(object, { request, url, query, params })` returns a Response or a promise of one.
 */

/** Matches every method, for paths another function routes further. */
export const ANY = '*';

/**
 * A handler that takes the request's JSON body: `(object, body, call)`.
 * @param {Function} handler
 * @returns {Function} A route handler
 */
export function withBody(handler) {
  return async (object, call) => handler(object, await call.request.json(), call);
}

/**
 * Answer a request with the first matching route, or 404.
 * @param {Array<[string, string | RegExp, Function]>} routes
 * @param {object} object - The Durable Object, passed to the handler
 * @param {Request} request
 * @returns {Promise<Response>}
 */
export async function dispatch(routes, object, request) {
  const url = new URL(request.url);
  for (const [method, path, handler] of routes) {
    if (method !== request.method && method !== ANY) continue;
    const match = typeof path === 'string' ? url.pathname === path && [] : path.exec(url.pathname)?.slice(1);
    if (match) return handler(object, { request, url, query: url.searchParams, params: match });
  }
  return new Response('Not Found', { status: 404 });
}
