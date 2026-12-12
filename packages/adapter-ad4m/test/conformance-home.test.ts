import { runConformance } from '@ad4m-spec/conformance';
import { createAd4mHome } from '../src/home.js';
import { createSharedFake, createFakeHome } from './fake-perspective.js';

// The adapter's home scope runs the HOME-requiring vectors — over the
// fake's agent/perspectives/neighbourhoods ports on a shared store.
runConformance(
  'adapter-ad4m-home',
  async () => {
    const shared = createSharedFake();
    const home = createFakeHome('did:test:alice', shared);
    return createAd4mHome({ ...home, linkLanguage: 'fake-link-language' });
  },
  { only: v => (v.requires ?? []).map(r => r.toUpperCase()).includes('HOME') },
);
