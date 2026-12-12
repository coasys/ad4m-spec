import { runConformance } from '@ad4m-spec/conformance';
import { createMemoryHome } from '@ad4m-spec/memory-scope';

// The home scope runs the HOME-requiring vectors (it is one agent's
// node scope — the regular suite runs on the plain memory scope).
runConformance(
  'memory-home',
  async () => createMemoryHome({ agent: 'did:test:alice' }).scope,
  { only: v => (v.requires ?? []).map(r => r.toUpperCase()).includes('HOME') },
);
