import { expect, test } from 'vitest';
import { property, shape, t } from '@ad4m-spec/core';
import { createAd4mScope } from '../src/index.js';
import { FakePerspective, createSharedFake } from './fake-perspective.js';

// A fresh scope over a perspective that already holds shapes (a page reload): parallel ASKs must
// all wait for the one shape load, not parse against an empty symbol table.
test('parallel asks on a fresh scope see the perspective\'s existing shapes', async () => {
  const shared = createSharedFake();
  const first = createAd4mScope({ perspective: new FakePerspective({ agent: 'did:a', shared }), agent: 'did:a', address: 'p://x' });
  await first.send(t('EMIT', undefined, t('CREATE', undefined, shape('Task', { properties: [property('title', 'string')] }))));
  await first.send(t('EMIT', undefined, t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', 'a'))));
  // A real executor answers shapes() over the network: slow it down.
  const slow = new FakePerspective({ agent: 'did:a', shared });
  const shapes = slow.shapes.bind(slow);
  slow.shapes = async () => { await new Promise((r) => setTimeout(r, 20)); return shapes(); };
  const fresh = createAd4mScope({ perspective: slow, agent: 'did:a', address: 'p://x' });
  const answers = await Promise.all([1, 2, 3].map(() => fresh.send(t('ASK', undefined, t('PATTERN', '/TASK(<t:TITLE>)')))));
  for (const a of answers) expect(a.symbol).toBe('MATCHES');
});
