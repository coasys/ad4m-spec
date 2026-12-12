import { test, expect } from 'vitest';
import { createMemoryScope } from '@ad4m-spec/memory-scope';
import {
  ask, emitBatch, create, update, del, describe, cancel, shape, property,
} from '@ad4m-spec/core';

const AGENT = 'did:test:alice';
const taskShape = shape('Task', {
  properties: [
    property('title', 'string', { required: true }),
    property('status', 'string'),
  ],
});

async function makeScope() {
  return createMemoryScope({ agent: AGENT });
}

test('install shape, create, ask', async () => {
  const s = await makeScope();
  let r = await s.send(emitBatch({ ops: [create({ shape: taskShape })] }));
  expect(r.symbol).toBe('RECEIPT');

  r = await s.send(emitBatch({
    ops: [create({ shape: 'Task', fields: { TITLE: 'Write spec', STATUS: 'todo' } })],
  }));
  expect(r.symbol).toBe('RECEIPT');
  const addr = r.children![0].value as string;

  const ans = await s.send(ask({ pattern: '/TASK(<title:TITLE>)' }));
  expect(ans.symbol).toBe('MATCHES');
  const m = ans.children![0];
  expect(m.children![0]).toMatchObject({ symbol: 'INSTANCE', value: addr });
  // the create's provenance rides on the INSTANCE child (spec 8.10 rule 4)
  expect(m.children![0].provenance).toMatchObject({ author: AGENT });
  expect(m.children![1]).toEqual({ symbol: 'SHAPE', value: 'Task' });
  const title = m.children![2];
  expect(title.symbol).toBe('title');
  expect(title.children![0].value).toBe('Write spec');
  expect(title.children![0].provenance?.author).toBe(AGENT);
});
