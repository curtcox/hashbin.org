import { describe, expect, it } from 'vitest';
import { canonicalCycleKey, checkLayerBoundaries, layerOf } from './check-boundaries.mjs';

describe('scripts/check-boundaries', () => {
  it('classifies architectural layers accurately', () => {
    expect(layerOf('src/durable-objects/clients/user-profile.js')).toBe('do-clients');
    expect(layerOf('src/durable-objects/user-profile.js')).toBe('do-impl');
    expect(layerOf('src/pricing/skus.js')).toBe('pricing');
    expect(layerOf('src/utils/money.js')).toBe('utils');
    expect(layerOf('workers/256t-content/src/index.js')).toBe('workers');
  });

  it('flags forbidden cross-layer and @clerk/backend imports', () => {
    const { counts } = checkLayerBoundaries([
      { path: 'src/api/bad.js', source: "import { createClerkClient } from '@clerk/backend';" },
      { path: 'src/durable-objects/clients/bad.js', source: "import { x } from '../user-profile.js';" },
      { path: 'src/utils/bad.js', source: "import { h } from '../api/content.js';" },
      { path: 'src/utils/ok.js', source: "import { jsonResponse } from '../api/conventions.js';" },
      { path: 'src/providers/sign-in/clerk.js', source: "import { createClerkClient } from '@clerk/backend';" },
    ]);

    expect(Object.keys(counts).sort()).toEqual([
      'boundary:clerk-provider-only:src/api/bad.js->@clerk/backend',
      'boundary:do-clients-leaf:src/durable-objects/clients/bad.js->src/durable-objects/user-profile.js',
      'boundary:utils-no-api-or-do:src/utils/bad.js->src/api/content.js',
    ]);
  });

  it('canonicalizes cycles independent of starting node', () => {
    expect(canonicalCycleKey(['b.js', 'a.js', 'c.js'])).toBe('cycle:a.js->c.js->b.js');
    expect(canonicalCycleKey(['c.js', 'b.js', 'a.js'])).toBe('cycle:a.js->c.js->b.js');
  });
});
