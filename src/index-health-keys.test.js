import { describe, expect, it } from 'vitest';
import { checkClerk, checkTally } from './health.js';

describe('checkTally', () => {
  it('is operational with a key and the tally binding', async () => {
    expect((await checkTally({ ENVIRONMENT: 'production', TALLY_KEY: 'tly_hashbin_x', TALLY: { fetch: async () => new Response() } })).status).toBe('operational');
  });

  it('is down without a key or a way to reach tally in production', async () => {
    expect((await checkTally({ ENVIRONMENT: 'production', TALLY: { fetch: async () => new Response() } })).message).toBe('TALLY_KEY is not set');
    expect((await checkTally({ ENVIRONMENT: 'production', TALLY_KEY: 'k', TALLY_ORIGIN: 'http://tally.example' })).status).toBe('down');
  });

  it('allows running locally without a tally', async () => {
    expect((await checkTally({ ENVIRONMENT: 'local' })).status).toBe('operational');
  });
});

describe('checkClerk', () => {
  it('is degraded with test keys in production', async () => {
    const result = await checkClerk({
      ENVIRONMENT: 'production',
      CLERK_SECRET_KEY: 'sk_test_abc',
      CLERK_PUBLISHABLE_KEY: 'pk_test_abc'
    });
    expect(result.status).toBe('degraded');
    expect(result.details.usingTestKeysInProduction).toBe(true);
  });

  it('is operational with live keys in production', async () => {
    const result = await checkClerk({
      ENVIRONMENT: 'production',
      CLERK_SECRET_KEY: 'sk_live_abc',
      CLERK_PUBLISHABLE_KEY: 'pk_live_abc'
    });
    expect(result.status).toBe('operational');
  });
});
