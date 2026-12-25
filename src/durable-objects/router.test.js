import { describe, expect, it } from 'vitest';
import { ANY, dispatch, withBody } from './router.js';

const text = value => new Response(String(value));
const routes = [
  ['GET', '/items', (object, { query }) => text(`${object.name} list ${query.get('limit')}`)],
  ['POST', '/items', withBody((object, body) => text(`${object.name} add ${body.id}`))],
  ['GET', /^\/items\/([^/]+)$/, (_object, { params }) => text(`get ${params[0]}`)],
  [ANY, /^\/nested\//, (_object, { request, url }) => text(`${request.method} ${url.pathname}`)],
];
const send = async (method, path, body) => {
  const response = await dispatch(routes, { name: 'box' }, new Request(`https://internal${path}`, { method, body: body && JSON.stringify(body) }));
  return [response.status, await response.text()];
};

describe('dispatch', () => {
  it('matches the method and the exact path, and passes the query and body', async () => {
    expect(await send('GET', '/items?limit=5')).toEqual([200, 'box list 5']);
    expect(await send('POST', '/items', { id: 7 })).toEqual([200, 'box add 7']);
  });

  it('passes a pattern\'s groups, and any method to a prefix', async () => {
    expect(await send('GET', '/items/a1')).toEqual([200, 'get a1']);
    expect(await send('DELETE', '/nested/x')).toEqual([200, 'DELETE /nested/x']);
  });

  it('answers 404 for an unknown path or method', async () => {
    expect((await send('GET', '/other'))[0]).toBe(404);
    expect((await send('DELETE', '/items'))[0]).toBe(404);
  });

  it('rejects when a handler throws, for the object to answer', async () => {
    await expect(dispatch([['GET', '/x', () => { throw new Error('no'); }]], {}, new Request('https://internal/x'))).rejects.toThrow('no');
    await expect(dispatch(routes, {}, new Request('https://internal/items', { method: 'POST', body: '{' }))).rejects.toThrow();
  });
});
