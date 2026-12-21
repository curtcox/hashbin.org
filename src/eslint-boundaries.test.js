import { describe, expect, it } from 'vitest';
import { ESLint } from 'eslint';

const eslint = new ESLint({ cwd: process.cwd() });

async function lintErrors(code, filePath) {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.filter(m => m.severity === 2).map(m => `${m.ruleId}: ${m.message}`);
}

describe('ESLint boundary rules (B30)', () => {
  it('blocks direct Durable Object access outside src/durable-objects/clients/', async () => {
    const violations = await lintErrors(
      'export const f = env => env.USER_PROFILES.get(env.USER_PROFILES.idFromName("u1"));\n',
      'src/api/example.js'
    );
    expect(violations.some(m => m.includes('src/durable-objects/clients/'))).toBe(true);

    const allowed = await lintErrors(
      'export const f = env => env.USER_PROFILES.get(env.USER_PROFILES.idFromName("u1"));\n',
      'src/durable-objects/clients/example.js'
    );
    expect(allowed).toEqual([]);
  });

  it('blocks raw new Response(JSON.stringify(...)) and local JSON helpers outside conventions.js', async () => {
    const raw = await lintErrors(
      'export const f = () => new Response(JSON.stringify({ ok: true }));\n',
      'src/api/example.js'
    );
    expect(raw.some(m => m.includes('src/api/conventions.js'))).toBe(true);

    const localFn = await lintErrors(
      'function json(data) { return Response.json(data); }\nexport default json;\n',
      'src/api/example.js'
    );
    expect(localFn.some(m => m.includes('src/api/conventions.js'))).toBe(true);

    const localArrow = await lintErrors(
      'export const json = data => Response.json(data);\n',
      'src/api/example.js'
    );
    expect(localArrow.some(m => m.includes('src/api/conventions.js'))).toBe(true);

    const allowed = await lintErrors(
      'export function jsonResponse(data) { return new Response(JSON.stringify(data)); }\n',
      'src/api/conventions.js'
    );
    expect(allowed).toEqual([]);
  });

  it('blocks local cent constants and bare 10_000 arithmetic outside src/utils/money.js', async () => {
    const constDef = await lintErrors(
      'export const MICRO_PER_CENT = 10_000;\n',
      'src/api/example.js'
    );
    expect(constDef.some(m => m.includes('src/utils/money.js'))).toBe(true);

    const bareMath = await lintErrors(
      'export const f = cents => cents * 10_000;\n',
      'src/api/example.js'
    );
    expect(bareMath.some(m => m.includes('src/utils/money.js'))).toBe(true);

    const allowed = await lintErrors(
      'export const MICRO_PER_CENT = 10_000;\nexport const f = c => c * 10_000;\n',
      'src/utils/money.js'
    );
    expect(allowed).toEqual([]);
  });

  it('blocks direct Clerk and R2 bucket access outside src/providers/', async () => {
    const clerk = await lintErrors(
      "import { createClerkClient } from '@clerk/backend';\nexport const f = env => createClerkClient({ secretKey: env.CLERK_SECRET_KEY });\n",
      'src/api/example.js'
    );
    expect(clerk.some(m => m.includes('src/providers/sign-in/'))).toBe(true);

    const r2 = await lintErrors(
      'export const f = env => env.CONTENT_BUCKET.get("k");\n',
      'src/api/example.js'
    );
    expect(r2.some(m => m.includes('src/providers/storage/'))).toBe(true);

    const allowed = await lintErrors(
      'export const f = env => env.CONTENT_BUCKET.get("k");\n',
      'src/providers/storage/example.js'
    );
    expect(allowed).toEqual([]);
  });
});
