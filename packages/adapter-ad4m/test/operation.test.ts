// OPERATION → one-step flow, CAN from the open transition + guard, INVOKE runs the actions.
import { describe, test, expect } from 'vitest';
import { type Tree, get } from '@ad4m-spec/core';
import { createAd4mScope } from '../src/index.js';
import { createSharedFake, FakePerspective } from './fake-perspective.js';

const setup = (agent = 'did:test:alice') => {
  const shared = createSharedFake();
  const fake = new FakePerspective({ agent, shared });
  return { shared, fake, scope: createAd4mScope({ perspective: fake, agent: agent }) };
};

const send = (scope: ReturnType<typeof createAd4mScope>, tree: Tree) => scope.send(tree);
const kids = (t: Tree): Tree[] => t.children ?? [];
const emit = (...ops: Tree[]): Tree => ({ symbol: 'EMIT', children: ops });
const create = (...children: Tree[]): Tree => ({ symbol: 'CREATE', children });

const POLL: Tree = {
  symbol: 'SHAPE', children: [
    { symbol: 'NAME', value: 'Poll' },
    { symbol: 'PROPERTY', children: [
      { symbol: 'NAME', value: 'question' }, { symbol: 'TYPE', value: 'string' }, { symbol: 'REQUIRED' }] },
    { symbol: 'PROPERTY', children: [
      { symbol: 'NAME', value: 'status' }, { symbol: 'TYPE', value: 'string' }] },
  ],
};

const CLOSE: Tree = {
  symbol: 'OPERATION', children: [
    { symbol: 'NAME', value: 'close' },
    { symbol: 'ON', value: 'Poll' },
    { symbol: 'REQUIRES', value: '/POLL(STATUS="open")' },
    { symbol: 'BY', value: 'author' },
    { symbol: 'ACTION', children: [
      { symbol: 'UPDATE', children: [
        { symbol: 'SET', children: [{ symbol: 'STATUS', value: 'closed' }] },
      ] },
    ] },
  ],
};

const receiptId = (receipt: Tree): string => {
  const id = kids(receipt).find(c => c.symbol === 'ID');
  if (typeof id?.value !== 'string') throw new Error(JSON.stringify(receipt));
  return id.value;
};

describe('OPERATION on the AD4M adapter', () => {
  test('author may close an open poll; a stranger may not; the guard flips after INVOKE', async () => {
    const { shared, scope } = setup();
    await send(scope, emit(create(POLL)));
    const id = receiptId(await send(scope, emit(create(
      { symbol: 'SHAPE', value: 'Poll' },
      { symbol: 'QUESTION', value: 'Lunch?' },
      { symbol: 'STATUS', value: 'open' },
    ))));
    const installed = await send(scope, emit(create(CLOSE)));
    expect(installed.symbol).toBe('RECEIPT');

    const can = await send(scope, {
      symbol: 'ASK', children: [{ symbol: 'CAN', children: [{ symbol: 'INSTANCE', value: id }] }],
    });
    expect(can.symbol).toBe('CAN');
    const allowed = kids(can).find(c => c.symbol === 'ALLOWED');
    expect(get(allowed ?? { symbol: '' }, 'NAME')).toBe('close');

    const bob = createAd4mScope({
      perspective: new FakePerspective({ agent: 'did:test:bob', shared }),
      agent: 'did:test:bob',
    });
    const bobCan = await send(bob, {
      symbol: 'ASK', children: [{ symbol: 'CAN', children: [{ symbol: 'INSTANCE', value: id }] }],
    });
    const denied = kids(bobCan).find(c => c.symbol === 'DENIED');
    expect(String(get(denied ?? { symbol: '' }, 'WHY'))).toContain('author');

    const invoked = await send(scope, emit({
      symbol: 'INVOKE', children: [
        { symbol: 'NAME', value: 'close' },
        { symbol: 'INSTANCE', value: id },
      ],
    }));
    expect(invoked.symbol).toBe('RECEIPT');
    expect(receiptId(invoked)).toBe(id);

    const after = await send(scope, {
      symbol: 'ASK', children: [{ symbol: 'PATTERN', value: '/POLL(<s:STATUS>)' }],
    });
    expect(JSON.stringify(after)).toContain('closed');

    const again = await send(scope, {
      symbol: 'ASK', children: [{ symbol: 'CAN', children: [{ symbol: 'INSTANCE', value: id }] }],
    });
    expect(kids(again).some(c => c.symbol === 'ALLOWED')).toBe(false);
    expect(kids(again).some(c => c.symbol === 'DENIED')).toBe(true);

    const second = await send(scope, emit({
      symbol: 'INVOKE', children: [
        { symbol: 'NAME', value: 'close' },
        { symbol: 'INSTANCE', value: id },
      ],
    }));
    expect(second.symbol).toBe('REFUSAL');
  });
});
