import { runConformance } from '@ad4m-spec/conformance';
import { createAd4mScope } from '../src/index.js';
import { createSharedFake, FakePerspective } from './fake-perspective.js';

// One shared store, one fake per agent DID — a neighbourhood of
// executors. `viewFor` hands each `by` step the perspective+neighbourhood
// that agent's own connection would expose; the scope then claims
// MULTI_AGENT/SIGNAL/RESOLVE(MEM) and runs the gated vectors.
runConformance('adapter-ad4m', async () => {
  const shared = createSharedFake();
  const fakes = new Map<string, FakePerspective>();
  const fakeFor = (agent: string): FakePerspective => {
    let f = fakes.get(agent);
    if (f === undefined) {
      f = new FakePerspective({ agent, shared });
      fakes.set(agent, f);
    }
    return f;
  };
  const alice = fakeFor('did:test:alice');
  return createAd4mScope({
    perspective: alice,
    agent: 'did:test:alice',
    neighbourhood: alice,
    expressions: alice,
    viewFor: agent => {
      const f = fakeFor(agent);
      return { perspective: f, neighbourhood: f };
    },
  });
});
