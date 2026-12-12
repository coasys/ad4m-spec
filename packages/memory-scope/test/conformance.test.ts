import { runConformance } from '@ad4m-spec/conformance';
import { createMemoryScope } from '@ad4m-spec/memory-scope';

runConformance('memory-scope', async () =>
  createMemoryScope({ agent: 'did:test:alice' }));
