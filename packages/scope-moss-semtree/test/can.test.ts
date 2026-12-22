/**
 * CAN over the Moss bus (MOSS-CAN.md): a poll tool declares an operation with a guard,
 * another tool's scope (We) asks CAN, invokes, and the owner's new record version lands
 * back in the pool.
 */
import { describe, test, expect } from 'vitest';
import { t, SD, S, type Tree, get, children } from '@ad4m-spec/core';
import { InProcessSemTreeHost, createMossSemtreeScope } from '../src/index.js';

const POLL = t(SD.SHAPE, undefined, t(SD.NAME, 'Poll'),
  t(SD.PROPERTY, undefined, t(SD.NAME, 'question'), t(SD.TYPE, 'string'), t(SD.REQUIRED)),
  t(SD.PROPERTY, undefined, t(SD.NAME, 'status'), t(SD.TYPE, 'string')));
const CLOSE = t('OPERATION', undefined, t(SD.NAME, 'close'), t('ON', 'Poll'),
  t(SD.REQUIRES, '/POLL(STATUS="open")'), t('BY', 'author'),
  t(SD.ACTION, undefined, t(S.UPDATE, undefined, t(S.SET, undefined, t('STATUS', 'closed')))));
const REOPEN = t('OPERATION', undefined, t(SD.NAME, 'reopen'), t('ON', 'Poll'),
  t(SD.REQUIRES, '/POLL(STATUS="closed")'), t('BY', 'anyone'),
  t(SD.ACTION, undefined, t(S.UPDATE, undefined, t(S.SET, undefined, t('STATUS', 'open')))));
const emit = (...ops: Tree[]) => t(S.EMIT, undefined, ...ops);
const canAsk = (id: string, agent?: string) => t(S.ASK, undefined, t('CAN', undefined, t(S.INSTANCE, id), ...(agent ? [t('AGENT', agent)] : [])));
const allowed = (a: Tree) => children(a, 'ALLOWED').map(x => get(x, SD.NAME));
const denied = (a: Tree) => children(a, 'DENIED').map(x => `${get(x, SD.NAME)}: ${get(x, 'WHY')}`);
const tick = () => new Promise(r => setTimeout(r, 0));

describe('CAN over the Moss bus', () => {
  test('a tool-declared operation answers CAN in another scope, and INVOKE round-trips through the owner', async () => {
    const host = new InProcessSemTreeHost({ matchBy: 'label' });
    const poll = createMossSemtreeScope({ services: host.services('poll-tool'), appletId: 'poll-tool', agent: 'did:test:alice', topic: 'group1' });
    expect((await poll.send(emit(t(S.CREATE, undefined, POLL)))).symbol).toBe('RECEIPT');
    expect((await poll.send(emit(t(S.CREATE, undefined, CLOSE)))).symbol).toBe('RECEIPT');
    expect((await poll.send(emit(t(S.CREATE, undefined, REOPEN)))).symbol).toBe('RECEIPT');
    const r = await poll.send(emit(t(S.CREATE, undefined, t(SD.SHAPE, 'Poll'), t('QUESTION', 'Lunch?'), t('STATUS', 'open'))));
    const id = String(r.children![0].value);

    // We: another tool on the same topic; knows only the shape, learns the operations from the bus
    const we = createMossSemtreeScope({ services: host.services('we'), appletId: 'we', agent: 'did:test:alice', topic: 'group1' });
    await we.send(emit(t(S.CREATE, undefined, POLL)));
    const d = await we.send(t(S.DESCRIBE));
    expect(JSON.stringify(d)).toContain('"OPERATION"');

    let a = await we.send(canAsk(id));
    console.log('CAN alice', JSON.stringify(a));
    expect(allowed(a)).toEqual(['close']);
    expect(denied(a)).toEqual(['reopen: guard-unmet: /POLL(STATUS="closed")']);
    expect(denied(await we.send(canAsk(id, 'did:test:bob')))[0]).toMatch(/^close: not-allowed/);

    // LIVE CAN: the button state follows the pool
    const live = await we.send(t(S.ASK, undefined, t('CAN', undefined, t(S.INSTANCE, id)), t(S.LIVE)));
    const pushes: Tree[] = [];
    we.on(String(get(live, S.HANDLE)), x => pushes.push(x));

    const inv = await we.send(emit(t('INVOKE', undefined, t(SD.NAME, 'close'), t(S.INSTANCE, id))));
    expect(get(inv, 'PENDING')).toMatch(/^inv:we\//);
    await tick();
    expect(poll.invocations.map(i => i.outcome)).toEqual(['RECEIPT']);
    expect(we.pool.get(id)!.fields.get('status')!.values).toEqual(['closed']);
    expect(we.pool.get(id)!.version).toBe(2);
    a = await we.send(canAsk(id));
    expect(allowed(a)).toEqual(['reopen']);
    expect(allowed(pushes.at(-1)!)).toEqual(['reopen']);

    // refused at the invoker when the guard fails; nothing is published
    const again = await we.send(emit(t('INVOKE', undefined, t(SD.NAME, 'close'), t(S.INSTANCE, id))));
    expect(again.symbol).toBe('REFUSAL');
  });

  test('the owner judges again: an invocation that bypasses the invoker check is refused', async () => {
    const host = new InProcessSemTreeHost({ matchBy: 'label' });
    const poll = createMossSemtreeScope({ services: host.services('poll-tool'), appletId: 'poll-tool', agent: 'did:test:alice' });
    await poll.send(emit(t(S.CREATE, undefined, POLL)));
    await poll.send(emit(t(S.CREATE, undefined, CLOSE)));
    const id = String((await poll.send(emit(t(S.CREATE, undefined, t(SD.SHAPE, 'Poll'), t('QUESTION', 'Q'), t('STATUS', 'open'))))).children![0].value);
    const rogue = host.services('rogue');
    await rogue.publishTree({ symbol: { context: 1, semtype: 2, id: 1 } as any, label: 'SPEC_INVOCATION', children: [
      { symbol: { context: 1, semtype: 2, id: 2 } as any, label: 'SPEC_IID', surface: 'inv:rogue/1' },
      { symbol: { context: 1, semtype: 2, id: 3 } as any, label: 'SPEC_NAME', surface: 'close' },
      { symbol: { context: 1, semtype: 2, id: 4 } as any, label: 'SPEC_INSTANCE', surface: id },
      { symbol: { context: 1, semtype: 2, id: 5 } as any, label: 'SPEC_BY', surface: 'did:test:bob' },
    ] });
    await tick();
    expect(poll.invocations[0].outcome).toMatch(/^not-allowed/);
    expect(poll.pool.get(id)!.version).toBe(1);
  });

  test('a role BY is refused — on declare here, and dropped when it arrives on the bus', async () => {
    const host = new InProcessSemTreeHost({ matchBy: 'label' });
    const poll = createMossSemtreeScope({ services: host.services('poll-tool'), appletId: 'poll-tool', agent: 'did:test:alice', topic: 'group1' });
    await poll.send(emit(t(S.CREATE, undefined, POLL)));
    // a role BY (the spec's FROM_ROLE form) is a valid spec form this scope
    // does not implement — refused not-supported, never read as a did
    const ASSIGN = t('OPERATION', undefined, t(SD.NAME, 'assign'), t('ON', 'Poll'),
      t('BY', undefined, t('FROM_ROLE', '/MEMBER(<did:DID>)')),
      t(SD.ACTION, undefined, t(S.UPDATE, undefined, t(S.SET, undefined, t('STATUS', 'assigned')))));
    const r = await poll.send(emit(t(S.CREATE, undefined, ASSIGN)));
    expect(r.symbol).toBe('REFUSAL');
    expect(JSON.stringify(r)).toContain('not-supported');

    // the same op arriving on the bus is dropped, not admitted
    const we = createMossSemtreeScope({ services: host.services('we'), appletId: 'we', agent: 'did:test:bob', topic: 'group1' });
    await we.send(emit(t(S.CREATE, undefined, POLL)));
    const rogue = host.services('rogue');
    await rogue.publishTree({ symbol: { context: 1, semtype: 2, id: 10 } as any, label: 'SPEC_OPERATION', children: [
      { symbol: { context: 1, semtype: 2, id: 11 } as any, label: 'SPEC_NAME', surface: 'assign' },
      { symbol: { context: 1, semtype: 2, id: 12 } as any, label: 'SPEC_DEF', surface: JSON.stringify(ASSIGN) },
    ] }, 'group1');
    await tick();
    expect(we.dropped.some(d => /operation:.*BY/.test(d.why))).toBe(true);
  });
});
