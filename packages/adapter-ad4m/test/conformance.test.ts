import { runConformance } from '@ad4m-spec/conformance';
import { createAd4mScope } from '../src/index.js';
import { createFakePerspective } from './fake-perspective.js';

runConformance('adapter-ad4m', async () =>
  createAd4mScope({
    perspective: createFakePerspective({ agent: 'did:test:alice' }),
    agent: 'did:test:alice',
  }));
