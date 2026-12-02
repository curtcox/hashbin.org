import { describe, expect, it } from 'vitest';
import { describeAssertion, describeSource, noteLines } from './content-provenance.js';

describe('content page provenance card (DBA B17 VX12)', () => {
  it('describes sources and how devicebasedauth.org knows them', () => {
    const actions = { kind: 'github.actions', asserted_by: 'workload', source: { repository: 'alice/site', sha: 'a94a8fe5ccb19ba61c4c0873d391e987982fbbd3', run_id: '42' } };
    expect(describeSource(actions)).toBe('Built by GitHub Actions in alice/site at a94a8fe (run 42)');
    expect(describeAssertion(actions)).toMatch(/workload credential/);
    const claude = { kind: 'claude.artifact', asserted_by: 'publisher', made_with: 'Claude', source: { url: 'https://claude.ai/public/artifacts/x' } };
    expect(describeSource(claude)).toBe('Made with Claude (https://claude.ai/public/artifacts/x)');
    expect(describeAssertion(claude)).toBe('as the publisher says');
    expect(describeSource({ kind: 'google.drive', made_with: 'Google Workspace', source: {} })).toBe('Made with Google Workspace');
  });

  it('turns publish-step notes into rows and skips missing ones', () => {
    expect(noteLines({ summary: { summary: 'Disk at 97%.' }, metadata: { title: 'Report', keywords: ['disk', 'ops'] }, translation: { language: 'fr', text: 'Disque à 97 %.' } })).toEqual([
      ['Title', 'Report'], ['Summary', 'Disk at 97%.'], ['Keywords', 'disk, ops'], ['Translation (fr)', 'Disque à 97 %.']
    ]);
    expect(noteLines({})).toEqual([]);
  });
});
