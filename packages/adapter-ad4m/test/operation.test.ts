// OPERATION → one-step flow, CAN from the open transition + guard, INVOKE runs the actions.
//
// Runs in both lanes (test/lane.ts): the default in-memory fake, and —
// with AD4M_REAL=1 — a real executor, where a second agent is a hosted
// tenant signing its own links.
import { describe, test, expect } from 'vitest';
import { type Tree, get } from '@ad4m-spec/core';
import { createAd4mScope } from '../src/index.js';
import { setup as laneSetup, wrapSubscribe } from './lane.js';

const setup = (opts?: { parties?: string[] }) => laneSetup(opts);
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

const canOf = (scope: ReturnType<typeof createAd4mScope>, id: string) =>
  send(scope, {
    symbol: 'ASK', children: [{ symbol: 'CAN', children: [{ symbol: 'INSTANCE', value: id }] }],
  });
const allowedNames = (a: Tree): string[] =>
  kids(a).filter(c => c.symbol === 'ALLOWED').map(c => String(get(c, 'NAME')));
const deniedWhy = (a: Tree, name: string): string | undefined => {
  const d = kids(a).find(c => c.symbol === 'DENIED' && get(c, 'NAME') === name);
  const w = d !== undefined ? get(d, 'WHY') : undefined;
  return w === undefined ? undefined : String(w);
};

const MEMBER: Tree = {
  symbol: 'SHAPE', children: [
    { symbol: 'NAME', value: 'Member' },
    { symbol: 'PROPERTY', children: [
      { symbol: 'NAME', value: 'did' }, { symbol: 'TYPE', value: 'string' }, { symbol: 'REQUIRED' }] },
  ],
};

/** `OPERATION … BY ( FROM_ROLE "/MEMBER(<did:DID>)" )` — the role form the
 *  spec already defines for FLOW (spec.md:519). */
const ASSIGN: Tree = {
  symbol: 'OPERATION', children: [
    { symbol: 'NAME', value: 'assign' },
    { symbol: 'ON', value: 'Poll' },
    { symbol: 'BY', children: [{ symbol: 'FROM_ROLE', value: '/MEMBER(<did:DID>)' }] },
    { symbol: 'ACTION', children: [
      { symbol: 'UPDATE', children: [
        { symbol: 'SET', children: [{ symbol: 'STATUS', value: 'assigned' }] },
      ] },
    ] },
  ],
};

const POKE: Tree = {
  symbol: 'OPERATION', children: [
    { symbol: 'NAME', value: 'poke' },
    { symbol: 'ON', value: 'Poll' },
    { symbol: 'BY', value: 'anyone' },
    { symbol: 'ACTION', children: [
      { symbol: 'UPDATE', children: [
        { symbol: 'SET', children: [{ symbol: 'STATUS', value: 'poked' }] },
      ] },
    ] },
  ],
};

const ROLE_GRANT_REVOKED = 'ad4m://flow/role_grant_revoked';

const memberGrant = (did: string): Tree =>
  create({ symbol: 'SHAPE', value: 'Member' }, { symbol: 'DID', value: did });

/** shapes + ASSIGN installed, one open poll — returns its id. */
const roleSetup = async (scope: ReturnType<typeof createAd4mScope>): Promise<string> => {
  await send(scope, emit(create(POLL), create(MEMBER)));
  const r = await send(scope, emit(create(ASSIGN)));
  expect(r.symbol).toBe('RECEIPT');
  return receiptId(await send(scope, emit(create(
    { symbol: 'SHAPE', value: 'Poll' },
    { symbol: 'QUESTION', value: 'Lunch?' },
    { symbol: 'STATUS', value: 'open' },
  ))));
};

const tombstone = (mid: string, did: string) =>
  ({ data: { source: mid, predicate: ROLE_GRANT_REVOKED, target: did } });

describe('OPERATION on the AD4M adapter', () => {
  test('author may close an open poll; a stranger may not; the guard flips after INVOKE', async () => {
    const { shared, scope } = await setup();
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

    const bob = await shared.scopeFor('bob');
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

  test('"anyone" still admits any agent', async () => {
    const { shared, scope } = await setup();
    await send(scope, emit(create(POLL)));
    expect((await send(scope, emit(create(POKE)))).symbol).toBe('RECEIPT');
    const id = receiptId(await send(scope, emit(create(
      { symbol: 'SHAPE', value: 'Poll' },
      { symbol: 'QUESTION', value: 'Lunch?' },
      { symbol: 'STATUS', value: 'open' },
    ))));
    const bob = await shared.scopeFor('bob');
    expect(allowedNames(await canOf(bob, id))).toContain('poke');
  });
});

describe('OPERATION BY ( FROM_ROLE … ) on the AD4M adapter', () => {
  test('holder allowed, non-holder denied naming the role, empty role denied', async () => {
    const { shared, scope } = await setup();
    const id = await roleSetup(scope);

    // empty role: no Member instance grants anyone
    let a = await canOf(scope, id);
    expect(allowedNames(a)).not.toContain('assign');
    expect(deniedWhy(a, 'assign')).toMatch(/role.*Member/i);

    // grant alice — the Member instance's DID link names her
    await send(scope, emit(memberGrant(shared.did('alice'))));
    a = await canOf(scope, id);
    expect(allowedNames(a)).toContain('assign');

    const bob = await shared.scopeFor('bob');
    const b = await canOf(bob, id);
    expect(allowedNames(b)).not.toContain('assign');
    expect(deniedWhy(b, 'assign')).toMatch(/role.*Member/i);
  });

  test('a revoked holder is refused', async () => {
    const { shared, scope } = await setup();
    const id = await roleSetup(scope);
    const mid = receiptId(await send(scope, emit(memberGrant(shared.did('alice')))));
    expect(allowedNames(await canOf(scope, id))).toContain('assign');

    // the executor's revocation: a signed tombstone naming the DID
    // (monotonic.rs ROLE_GRANT_REVOKED_PREDICATE) — the grant is never deleted
    await shared.addLink(tombstone(mid, shared.did('alice')));
    const a = await canOf(scope, id);
    expect(allowedNames(a)).not.toContain('assign');
    expect(deniedWhy(a, 'assign')).toMatch(/role.*Member/i);
  });

  test('malformed BY refused at install', async () => {
    const { scope } = await setup();
    await send(scope, emit(create(POLL), create(MEMBER)));
    const withBy = (by: Tree): Tree => ({
      ...ASSIGN, children: (ASSIGN.children ?? []).map(c => c.symbol === 'BY' ? by : c),
    });
    // a FROM_ROLE pattern with no DID capture
    const noCapture = await send(scope, emit(create(withBy(
      { symbol: 'BY', children: [{ symbol: 'FROM_ROLE', value: '/MEMBER' }] },
    ))));
    expect(noCapture.symbol).toBe('REFUSAL');
    expect(JSON.stringify(noCapture)).toMatch(/capture/i);
    // a FROM_ROLE whose pattern does not parse
    const unparseable = await send(scope, emit(create(withBy(
      { symbol: 'BY', children: [{ symbol: 'FROM_ROLE', value: 'not a pattern' }] },
    ))));
    expect(unparseable.symbol).toBe('REFUSAL');
    // a BY child that is neither a string nor a FROM_ROLE
    const wrongChild = await send(scope, emit(create(withBy(
      { symbol: 'BY', children: [{ symbol: 'SOMETHING', value: 'x' }] },
    ))));
    expect(wrongChild.symbol).toBe('REFUSAL');
    // a BY carrying both a value and children
    const both = await send(scope, emit(create(withBy(
      { symbol: 'BY', value: 'author', children: [{ symbol: 'FROM_ROLE', value: '/MEMBER(<did:DID>)' }] },
    ))));
    expect(both.symbol).toBe('REFUSAL');
  });

  test('LIVE CAN re-answers when a role grant is added', async () => {
    const { shared, scope } = await setup();
    const id = await roleSetup(scope);
    const live = await send(scope, {
      symbol: 'ASK', children: [
        { symbol: 'CAN', children: [{ symbol: 'INSTANCE', value: id }] },
        { symbol: 'LIVE' },
      ],
    });
    const handle = String(get(live, 'HANDLE'));
    const pushes: Tree[] = [];
    scope.on(handle, x => pushes.push(x));
    expect(deniedWhy(live, 'assign')).toMatch(/role.*Member/i);

    await send(scope, emit(memberGrant(shared.did('alice'))));
    await shared.waitFor(() => pushes.length > 0, 'live CAN re-answer');
    const last = pushes.at(-1);
    expect(last?.symbol).toBe('CAN');
    expect(allowedNames(last!)).toContain('assign');
  });

  test('LIVE CAN re-answers when a role grant is revoked', async () => {
    const { shared, scope } = await setup();
    const id = await roleSetup(scope);
    const mid = receiptId(await send(scope, emit(memberGrant(shared.did('alice')))));
    const live = await send(scope, {
      symbol: 'ASK', children: [
        { symbol: 'CAN', children: [{ symbol: 'INSTANCE', value: id }] },
        { symbol: 'LIVE' },
      ],
    });
    expect(allowedNames(live)).toContain('assign');
    const handle = String(get(live, 'HANDLE'));
    const pushes: Tree[] = [];
    scope.on(handle, x => pushes.push(x));

    await shared.addLink(tombstone(mid, shared.did('alice')));
    await shared.waitFor(() => pushes.length > 0, 'live CAN re-answer');
    const last = pushes.at(-1);
    expect(last?.symbol).toBe('CAN');
    expect(allowedNames(last!)).not.toContain('assign');
    expect(deniedWhy(last!, 'assign')).toMatch(/role.*Member/i);
  });

  const liveCan = (id: string): Tree => ({
    symbol: 'ASK', children: [
      { symbol: 'CAN', children: [{ symbol: 'INSTANCE', value: id }] }, { symbol: 'LIVE' },
    ],
  });

  test('a revocation that lands while the LIVE CAN starts is in the first answer', async () => {
    const { shared, port, scope } = await setup();
    const id = await roleSetup(scope);
    const mid = receiptId(await send(scope, emit(memberGrant(shared.did('alice')))));
    let injected = false;
    const wport = wrapSubscribe(port, async (orig, uuid, q) => {
      if (!injected && 'className' in q && q.className === 'Member') {
        injected = true;
        await shared.addLink(tombstone(mid, shared.did('alice')));
      }
      return orig(uuid, q);
    });
    const wscope = createAd4mScope({ perspective: wport, agent: shared.did('alice') });
    const live = await send(wscope, liveCan(id));
    expect(live.symbol).toBe('CAN');
    expect(allowedNames(live)).not.toContain('assign');
  });

  test('a LIVE CAN is refused when a role cannot be watched', async () => {
    const { shared, port, scope } = await setup();
    const id = await roleSetup(scope);
    await send(scope, emit(memberGrant(shared.did('alice'))));
    const wport = wrapSubscribe(port, (orig, uuid, q, opts) => {
      if ('className' in q && q.className === 'Member') return Promise.reject(new Error('no such subscription'));
      return orig(uuid, q, opts as never);
    });
    const wscope = createAd4mScope({ perspective: wport, agent: shared.did('alice') });
    expect((await send(wscope, liveCan(id))).symbol).toBe('REFUSAL');
  });

  test('INVOKE by a non-holder is refused not-allowed naming the role', async () => {
    const { shared, scope } = await setup();
    const id = await roleSetup(scope);
    await send(scope, emit(memberGrant(shared.did('alice'))));
    const bob = await shared.scopeFor('bob');
    const r = await send(bob, emit({
      symbol: 'INVOKE', children: [
        { symbol: 'NAME', value: 'assign' },
        { symbol: 'INSTANCE', value: id },
      ],
    }));
    expect(r.symbol).toBe('REFUSAL');
    expect(JSON.stringify(r)).toContain('not-allowed');
    expect(JSON.stringify(r)).toMatch(/role.*Member/i);
    // and the holder's INVOKE applies the action
    const ok = await send(scope, emit({
      symbol: 'INVOKE', children: [
        { symbol: 'NAME', value: 'assign' },
        { symbol: 'INSTANCE', value: id },
      ],
    }));
    expect(ok.symbol).toBe('RECEIPT');
    const after = await send(scope, {
      symbol: 'ASK', children: [{ symbol: 'PATTERN', value: '/POLL(<s:STATUS>)' }],
    });
    expect(JSON.stringify(after)).toContain('assigned');
  });
});

describe('OPERATION BY "<did>" on the AD4M adapter', () => {
  // MOSS-CAN §1: `?BY "anyone" | "author" | <did>…` — the Moss adapter's
  // judge already admits `b === agent`; the AD4M adapter must too.
  const VETO = (bobDid: string): Tree => ({
    symbol: 'OPERATION', children: [
      { symbol: 'NAME', value: 'veto' },
      { symbol: 'ON', value: 'Poll' },
      { symbol: 'BY', value: bobDid },
      { symbol: 'ACTION', children: [
        { symbol: 'UPDATE', children: [
          { symbol: 'SET', children: [{ symbol: 'STATUS', value: 'vetoed' }] },
        ] },
      ] },
    ],
  });
  const withBy = (op: Tree, ...bys: Tree[]): Tree => ({
    ...op,
    children: [
      ...(op.children ?? []).filter(c => c.symbol !== 'BY'),
      ...bys,
    ],
  });
  const invoke = (scope: ReturnType<typeof createAd4mScope>, name: string, id: string) =>
    send(scope, emit({
      symbol: 'INVOKE', children: [
        { symbol: 'NAME', value: name }, { symbol: 'INSTANCE', value: id }],
    }));

  test('a bare DID admits exactly that agent; CAN and INVOKE judge alike', async () => {
    const { shared, scope } = await setup({ parties: ['bob'] });
    await send(scope, emit(create(POLL)));
    expect((await send(scope, emit(create(VETO(shared.did('bob')))))).symbol).toBe('RECEIPT');
    const id = receiptId(await send(scope, emit(create(
      { symbol: 'SHAPE', value: 'Poll' },
      { symbol: 'QUESTION', value: 'Lunch?' },
      { symbol: 'STATUS', value: 'open' },
    ))));

    // the author is alice — she may NOT veto; only bob may
    const a = await canOf(scope, id);
    expect(allowedNames(a)).not.toContain('veto');
    expect(deniedWhy(a, 'veto')).toContain(shared.did('bob'));
    expect((await invoke(scope, 'veto', id)).symbol).toBe('REFUSAL');

    const bob = await shared.scopeFor('bob');
    const b = await canOf(bob, id);
    expect(allowedNames(b)).toContain('veto');
    expect((await invoke(bob, 'veto', id)).symbol).toBe('RECEIPT');
    const after = await send(scope, {
      symbol: 'ASK', children: [{ symbol: 'PATTERN', value: '/POLL(<s:STATUS>)' }],
    });
    expect(JSON.stringify(after)).toContain('vetoed');
  });

  test('KNOWN LIMIT: BY binds the adapter only, a client that writes directly is not stopped', async () => {
    const { shared, scope } = await setup({ parties: ['bob', 'carol'] });
    await send(scope, emit(create(POLL)));
    await send(scope, emit(create(VETO(shared.did('carol')))));
    const id = receiptId(await send(scope, emit(create(
      { symbol: 'SHAPE', value: 'Poll' }, { symbol: 'QUESTION', value: 'Lunch?' },
      { symbol: 'STATUS', value: 'open' },
    ))));
    const bob = await shared.scopeFor('bob');
    expect(allowedNames(await canOf(bob, id))).not.toContain('veto');
    await (await shared.perspectiveFor('bob')).mutate([
      { op: 'update', class: 'Poll', id, set: { status: 'vetoed' } }]);
    expect(JSON.stringify(await send(scope, {
      symbol: 'ASK', children: [{ symbol: 'PATTERN', value: '/POLL(<s:STATUS>)' }],
    }))).toContain('vetoed');
  });

  test('the DID compares exactly — a different DID never widens', async () => {
    const { shared, scope } = await setup({ parties: ['bob'] });
    const bobDid = shared.did('bob');
    await send(scope, emit(create(POLL)));
    expect((await send(scope, emit(create(VETO(bobDid))))).symbol).toBe('RECEIPT');
    const id = receiptId(await send(scope, emit(create(
      { symbol: 'SHAPE', value: 'Poll' },
      { symbol: 'QUESTION', value: 'Lunch?' },
      { symbol: 'STATUS', value: 'open' },
    ))));
    // exact-only: the same DID admits; every variation (different, appended,
    // case-flipped) is a different agent — judge-only scopes, no writes.
    for (const agent of [shared.did('alice'), `${bobDid}2`, bobDid.toUpperCase(), bobDid]) {
      const s = shared.judgeScope(agent);
      const allowed = allowedNames(await canOf(s, id)).includes('veto');
      expect(allowed).toBe(agent === bobDid);
    }
  });

  test('mixed BY entries are alternatives — author or the named DID', async () => {
    const { shared, scope } = await setup({ parties: ['bob', 'carol'] });
    await send(scope, emit(create(POLL)));
    const mixed = withBy(VETO(shared.did('bob')),
      { symbol: 'BY', value: 'author' }, { symbol: 'BY', value: shared.did('carol') });
    expect((await send(scope, emit(create(mixed)))).symbol).toBe('RECEIPT');
    const id = receiptId(await send(scope, emit(create(
      { symbol: 'SHAPE', value: 'Poll' },
      { symbol: 'QUESTION', value: 'Lunch?' },
      { symbol: 'STATUS', value: 'open' },
    ))));
    expect(allowedNames(await canOf(scope, id))).toContain('veto'); // alice authored it
    expect(allowedNames(await canOf(await shared.scopeFor('carol'), id))).toContain('veto');
    const b = await canOf(await shared.scopeFor('bob'), id);
    expect(allowedNames(b)).not.toContain('veto');
    expect(deniedWhy(b, 'veto')).toContain('author');
    expect(deniedWhy(b, 'veto')).toContain(shared.did('carol'));
  });

  test('a DID BY beside a role BY is an alternative too', async () => {
    const { shared, scope } = await setup({ parties: ['bob', 'carol'] });
    const id = await roleSetup(scope);
    const nominate: Tree = {
      ...ASSIGN,
      children: (ASSIGN.children ?? []).map(c =>
        c.symbol === 'NAME' ? { ...c, value: 'nominate' } : c),
    };
    const op = withBy(nominate,
      { symbol: 'BY', children: [{ symbol: 'FROM_ROLE', value: '/MEMBER(<did:DID>)' }] },
      { symbol: 'BY', value: shared.did('carol') });
    expect((await send(scope, emit(create(op)))).symbol).toBe('RECEIPT');
    // carol holds no role but is named
    expect(allowedNames(await canOf(await shared.scopeFor('carol'), id))).toContain('nominate');
    // the role still admits its holder
    await send(scope, emit(memberGrant(shared.did('alice'))));
    expect(allowedNames(await canOf(scope, id))).toContain('nominate');
    const b = await canOf(await shared.scopeFor('bob'), id);
    expect(allowedNames(b)).not.toContain('nominate');
    expect(deniedWhy(b, 'nominate')).toContain(shared.did('carol'));
  });

  test('a malformed DID is refused at install', async () => {
    const { scope } = await setup();
    await send(scope, emit(create(POLL)));
    for (const bad of [
      'did:', 'did:test', 'did:test:', 'did::x',
      'did:test:alice bob', 'did:test:alice/bob', 'not a did', 'didx:y:z',
      'DID:test:alice', 'did:9lives:x',
    ]) {
      const r = await send(scope, emit(create(withBy(VETO('did:test:bob'), { symbol: 'BY', value: bad }))));
      expect(r.symbol, `BY "${bad}"`).toBe('REFUSAL');
      expect(get(r, 'WHAT'), `BY "${bad}"`).toContain('BY');
    }
    // and a well-formed DID installs
    expect((await send(scope, emit(create(
      VETO('did:key:z6MkhaXgBZ3SmR7ZabCDefGhij'),
    )))).symbol).toBe('RECEIPT');
  });
});
