import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { generate256tHash } from './utils/hash256t.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const unescape = text => text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&amp;', '&');

describe('alias guide examples', () => {
  const page = read('frontend/docs/aliases.html');

  it('shows the published sources exactly', () => {
    const shown = [...page.matchAll(/<pre data-source="([^"]+)"><code>([\s\S]*?)<\/code><\/pre>/g)];
    expect(shown.map(([, file]) => file)).toEqual(['home.html', 'todo-app/index.html']);
    for (const [, file, source] of shown) expect(unescape(source)).toBe(read(`examples/aliases/${file}`).trimEnd());
  });

  it('links the todo landing page to the source of the deployed app', async () => {
    const cid = await generate256tHash(new TextEncoder().encode(read('examples/aliases/todo-app/index.html')));
    expect(read('examples/aliases/todo.html')).toContain(`https://256t.us/${cid}.txt`);
  });

  it('uses only HTML that works on the content host in the pages names point at', () => {
    for (const file of ['home-v1.html', 'home.html', 'todo.html', 'for-sale.html']) {
      expect(read(`examples/aliases/${file}`)).not.toMatch(/<(script|style|img|link|form|iframe)\b|\sstyle=/);
    }
  });

  it('links every live name', () => {
    for (const link of ['https://256t.us/@example-home', 'https://256t.us/@example-todo', '/aliases/view.html?name=example-for-sale', 'https://todo.hashbin.page/']) {
      expect(page).toContain(`href="${link}"`);
    }
  });
});
