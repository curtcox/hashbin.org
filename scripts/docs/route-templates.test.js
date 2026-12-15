import { describe, it, expect } from 'vitest';
import { routeTemplates, handlerSummary, operationId } from './route-templates.mjs';
import { apiRoutes } from '../../src/api-routes.js';

describe('path templates for regex routes (^docs-second)', () => {
  it('names parameters after the segment before them and expands literal alternatives', () => {
    expect(routeTemplates(/^\/api\/aliases\/([^/]+)\/offers\/([^/]+)\/(accept|decline)$/)).toEqual(['/api/aliases/{name}/offers/{offer_id}/accept', '/api/aliases/{name}/offers/{offer_id}/decline']);
    expect(routeTemplates(/^\/\.well-known\/oauth-protected-resource(\/mcp)?$/)).toEqual(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']);
    expect(routeTemplates(/^\/api\/uploads\/([^/]+)\/(parts\/[0-9]+|complete|abort)$/)).toEqual(['/api/uploads/{upload_id}/parts/{part}', '/api/uploads/{upload_id}/complete', '/api/uploads/{upload_id}/abort']);
    expect(routeTemplates(/^\/api\/content\/([^/]+)\/provenance\/(prv_[0-9A-Z]{16})$/)).toEqual(['/api/content/{cid}/provenance/{statement_id}']);
    expect(routeTemplates(/^\/api\/imports\/(github|microsoft|google)\/run$/)).toEqual(['/api/imports/{vendor}/run']);
    expect(routeTemplates(/^\/api\/things\/([^/]+)\/([^/]+)$/)).toEqual(['/api/things/{id}/{id2}']);
  });
  it('gives every regex route templates without regex syntax, and no operationId twice', () => {
    const ids = new Set();
    for (const route of apiRoutes()) {
      const paths = typeof route.path === 'string' ? [route.path] : routeTemplates(route.path);
      for (const path of paths) {
        expect(path, route.path.source).toMatch(/^\/[A-Za-z0-9/_.{}-]*$/);
        for (const method of [].concat(route.method)) {
          const id = operationId(method, path);
          expect(ids.has(id), id).toBe(false);
          ids.add(id);
        }
      }
    }
  });
  it('summarises a route by the handler it calls', () => {
    expect(handlerSummary(function handleRunSteps() {})).toBe('Run Steps');
    expect(handlerSummary((request, env, m) => handleX(request, env, m[1]))).toBe('X');
  });
});
function handleX() {}
