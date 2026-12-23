// scope.test.ts — scope-level behaviour the vectors cannot express:
// forged votes, ambiguous class picks, diff-form live updates, an
// update landing before subscribe resolves, an unreadable flow state.
//
// Runs in both lanes (test/lane.ts): the default in-memory fake, and —
// with AD4M_REAL=1 — a real executor, where a second agent is a hosted
// tenant signing its own links.

import { describe, test, expect } from 'vitest';
import { type Tree, get } from '@ad4m-spec/core';
import { createAd4mScope } from '../src/index.js';
import { flowDefToFlow, linksToFlowTree, type ModelQueryJson } from '../src/flowmap.js';
import { setup as laneSetup, wrapSubscribe, wrapObj, REAL } from './lane.js';

const setup = (opts?: { parties?: string[] }) => laneSetup(opts);

const send = async (scope: ReturnType<typeof createAd4mScope>, tree: Tree): Promise<Tree> =>
  scope.send(tree);

const kids = (t: Tree): Tree[] => t.children ?? [];

const TASK_SHAPE: Tree = {
  symbol: 'SHAPE', children: [
    { symbol: 'NAME', value: 'Task' },
    { symbol: 'PROPERTY', children: [
      { symbol: 'NAME', value: 'title' },
      { symbol: 'TYPE', value: 'string' },
      { symbol: 'REQUIRED' }] },
    { symbol: 'PROPERTY', children: [
      { symbol: 'NAME', value: 'status' },
      { symbol: 'TYPE', value: 'string' }] },
  ],
};

const REVIEW_FLOW = (consensusN: number): Tree => ({
  symbol: 'FLOW', children: [
    { symbol: 'NAME', value: 'Review' },
    { symbol: 'INPUT_TYPES', value: 'Task' },
    { symbol: 'STATE', children: [
      { symbol: 'NAME', value: 'start' }, { symbol: 'VALUE', value: 0 }] },
    { symbol: 'STATE', children: [
      { symbol: 'NAME', value: 'reviewed' }, { symbol: 'VALUE', value: 1 },
      { symbol: 'CONSENSUS_RULE', children: [{ symbol: 'N', value: consensusN }] }] },
    { symbol: 'TRANSITION', children: [
      { symbol: 'ACTION_NAME', value: 'review' },
      { symbol: 'FROM_STATE', value: 'start' },
      { symbol: 'TO_STATE', value: 'reviewed' }] },
  ],
});

const emit = (...ops: Tree[]): Tree => ({ symbol: 'EMIT', children: ops });
const create = (...children: Tree[]): Tree => ({ symbol: 'CREATE', children });
const ask = (pattern: string): Tree => ({ symbol: 'ASK', children: [{ symbol: 'PATTERN', value: pattern }] });
const liveAsk = (pattern: string): Tree => ({
  symbol: 'ASK', children: [{ symbol: 'PATTERN', value: pattern }, { symbol: 'LIVE' }],
});

const receiptId = (receipt: Tree): string => {
  const id = kids(receipt).find(c => c.symbol === 'ID');
  if (typeof id?.value !== 'string') throw new Error(`no ID on ${JSON.stringify(receipt)}`);
  return id.value;
};

/** The `p` capture's PROPOSAL child of the first MATCH. */
const proposalOf = (matches: Tree): Tree => {
  const p = kids(matches)[0]?.children?.find(c => c.symbol === 'p');
  const prop = kids(p ?? { symbol: '' }).find(c => c.symbol === 'PROPOSAL');
  if (prop === undefined) throw new Error(`no PROPOSAL in ${JSON.stringify(matches)}`);
  return prop;
};

describe('forged votes (F5)', () => {
  test('an acceptedBy link signed by a different DID than it names does not count', async () => {
    const { shared, scope } = await setup({ parties: ['bob', 'carol'] });
    await send(scope, emit(create(TASK_SHAPE)));
    await send(scope, emit(create(REVIEW_FLOW(3))));

    const task = receiptId(await send(scope, emit(create(
      { symbol: 'SHAPE', value: 'Task' }, { symbol: 'TITLE', value: 'x' }))));
    const run = receiptId(await send(scope, emit(create(
      { symbol: 'RUN', children: [
        { symbol: 'FLOW', value: 'Review' }, { symbol: 'INSTANCE', value: task }] }))));
    const prop = receiptId(await send(scope, emit(
      { symbol: 'PROPOSE', children: [
        { symbol: 'RUN', value: run }, { symbol: 'TO_STATE', value: 'reviewed' }] })));

    // a vote naming alice but authored by carol — on the real lane a real
    // signature by the tenant, still not the voter it names
    await shared.injectLink(prop, 'ad4m://acceptedBy', 'carol', `literal:string:${shared.did('alice')}`);
    if (!REAL) {
      // a valid-looking self-vote with a broken signature — a real executor
      // never emits invalid proofs, so this arm exists on the fake only
      await shared.injectLink(prop, 'ad4m://acceptedBy', 'mallory', `literal:string:${shared.did('mallory')}`, { valid: false });
    }

    const m = await send(scope, ask('/RUN(*<p:PROPOSAL>)'));
    const votes = kids(proposalOf(m)).filter(c => c.symbol === 'ACCEPTED_BY');
    expect(votes).toEqual([]);

    // a real self-vote from bob DOES count — the filter is not "no votes"
    const bobScope = await shared.scopeFor('bob');
    await send(bobScope, emit({ symbol: 'ACCEPT', children: [{ symbol: 'PROPOSAL', value: prop }] }));

    const m2 = await send(scope, ask('/RUN(*<p:PROPOSAL>)'));
    const votes2 = kids(proposalOf(m2)).filter(c => c.symbol === 'ACCEPTED_BY');
    expect(votes2.map(v => v.value)).toEqual([shared.did('bob')]);
  });
});

describe('ambiguous class pick (F8)', () => {
  test('an instance conforming to two equally specific classes refuses UPDATE', async () => {
    const { shared, scope } = await setup();
    // both shapes require `title` — the same predicate path under the
    // shared namespace. Each also carries its own type flag, so the
    // instance gets ShapeB's flag injected too: it then satisfies both
    // structurally, with the same required-triple count
    const shape = (name: string): Tree => ({
      symbol: 'SHAPE', children: [
        { symbol: 'NAME', value: name },
        { symbol: 'PROPERTY', children: [
          { symbol: 'NAME', value: 'title' },
          { symbol: 'TYPE', value: 'string' },
          { symbol: 'REQUIRED' }] },
      ],
    });
    await send(scope, emit(create(shape('ShapeA')), create(shape('ShapeB'))));
    const inst = receiptId(await send(scope, emit(create(
      { symbol: 'SHAPE', value: 'ShapeA' }, { symbol: 'TITLE', value: 'x' }))));
    await shared.addLink({ data: { source: inst, predicate: 'ad4m://type', target: 'spec://ShapeB' } });

    const ans = await send(scope, emit({
      symbol: 'UPDATE', children: [
        { symbol: 'INSTANCE', value: inst },
        { symbol: 'SET', children: [{ symbol: 'TITLE', value: 'y' }] }],
    }));
    expect(ans.symbol).toBe('REFUSAL');
    expect(kids(ans).find(c => c.symbol === 'KIND')?.value).toBe('invalid');
    expect(kids(ans).find(c => c.symbol === 'WHAT')?.value).toBe('EMIT/INSTANCE');
  });
});

describe('live updates (F7)', () => {
  test('a diff-form {ids, upsert} update re-answers from its payload', async () => {
    const { shared, scope } = await setup();
    // the fake can emit either wire form; the real executor's own form is
    // whatever it sends — the assertion below covers it either way
    if (!REAL) shared.fake!.diffUpdates = true;
    await send(scope, emit(create(TASK_SHAPE)));
    await send(scope, emit(create(
      { symbol: 'SHAPE', value: 'Task' }, { symbol: 'TITLE', value: 'one' })));

    const first = await send(scope, {
      symbol: 'ASK', children: [
        { symbol: 'PATTERN', value: '/TASK(TITLE)' },
        { symbol: 'LIVE' }],
    });
    const handle = kids(first).find(c => c.symbol === 'HANDLE')?.value as string;
    const pushed: Tree[] = [];
    scope.on(handle, a => pushed.push(a));

    const t2 = receiptId(await send(scope, emit(create(
      { symbol: 'SHAPE', value: 'Task' }, { symbol: 'TITLE', value: 'two' }))));

    await shared.waitFor(() => pushed.length > 0, 'live ask re-answer');
    const last = pushed[pushed.length - 1];
    const instances = kids(last).map(m => kids(m).find(c => c.symbol === 'INSTANCE')?.value);
    expect(instances).toContain(t2);
  });

  test.skipIf(REAL)('an update landing before subscribe resolves is not lost', async () => {
    const { shared, scope } = await setup();
    await send(scope, emit(create(TASK_SHAPE)));
    // the wire beats subscribe's resolve: a diff update for the new
    // subscription lands while the ask has only the global listener —
    // it must be buffered, not dropped. Fake-only: the hook that fires
    // between registration and the first result is the fake's; on a real
    // executor that timing is not reachable from a client.
    const newId = 'mem://early-bird';
    shared.fake!.diffUpdates = true;
    shared.fake!.onBeforeSubscribeResult = (subscriptionId: string) => {
      for (const l of shared.fake!.updateListeners) {
        l({
          subscriptionId, revision: 1,
          ids: [newId],
          upsert: [{ id: newId, title: 'early' }],
        });
      }
    };

    const first = await send(scope, {
      symbol: 'ASK', children: [
        { symbol: 'PATTERN', value: '/TASK(TITLE)' },
        { symbol: 'LIVE' }],
    });
    const handle = kids(first).find(c => c.symbol === 'HANDLE')?.value as string;
    const pushed: Tree[] = [];
    scope.on(handle, a => pushed.push(a));

    await shared.waitFor(() => pushed.length > 0, 'live ask re-answer');
    const last = pushed[pushed.length - 1];
    const instances = kids(last).map(m => kids(m).find(c => c.symbol === 'INSTANCE')?.value);
    expect(instances).toContain(newId);
  });
});

describe('unavailable flow state (F9)', () => {
  test('a failing flowStates surfaces as REFUSAL unavailable, not an empty state', async () => {
    const { shared, port, scope } = await setup();
    await send(scope, emit(create(TASK_SHAPE)));
    await send(scope, emit(create(REVIEW_FLOW(1))));
    const task = receiptId(await send(scope, emit(create(
      { symbol: 'SHAPE', value: 'Task' }, { symbol: 'TITLE', value: 'x' }))));
    await send(scope, emit(create(
      { symbol: 'RUN', children: [
        { symbol: 'FLOW', value: 'Review' }, { symbol: 'INSTANCE', value: task }] })));

    const broken = wrapObj(port, {
      flowStates: () => Promise.reject(new Error('executor gone')),
    });
    const bscope = createAd4mScope({ perspective: broken, agent: shared.did('alice') });
    const ans = await send(bscope, ask('/RUN(*<s:STATE>)'));

    expect(ans.symbol).toBe('REFUSAL');
    expect(kids(ans).find(c => c.symbol === 'KIND')?.value).toBe('unavailable');
  });
});

describe('shape with no required field (type flag)', () => {
  // The executor resolves class membership structurally; a class with
  // no required triples never matches. The adapter gives every shape a
  // fixed-value type flag, so such instances stay addressable.
  const NOTE: Tree = {
    symbol: 'SHAPE', children: [
      { symbol: 'NAME', value: 'Note' },
      { symbol: 'PROPERTY', children: [
        { symbol: 'NAME', value: 'body' }, { symbol: 'TYPE', value: 'string' }] },
    ],
  };

  test('is created, then updated and deleted in later EMITs', async () => {
    const { scope } = await setup();
    await send(scope, emit(create(NOTE)));
    const inst = receiptId(await send(scope, emit(create({ symbol: 'SHAPE', value: 'Note' }))));

    const upd = await send(scope, emit({
      symbol: 'UPDATE', children: [
        { symbol: 'INSTANCE', value: inst },
        { symbol: 'SET', children: [{ symbol: 'BODY', value: 'hello' }] }],
    }));
    expect(upd.symbol).not.toBe('REFUSAL');

    const m = await send(scope, ask('/NOTE(*<b:BODY>)'));
    expect(kids(m).length).toBe(1);
    const cap = kids(kids(m)[0]).find(c => c.symbol === 'b');
    expect(kids(cap ?? { symbol: '' }).find(c => c.symbol === 'BODY')?.value).toBe('hello');
    // the flag is a type marker, not a user field
    expect(JSON.stringify(m)).not.toMatch(/__TYPE|__type|ad4m:\/\/type/);

    const desc = await send(scope, { symbol: 'DESCRIBE' });
    expect(JSON.stringify(desc)).not.toMatch(/__TYPE|__type/);

    const del = await send(scope, emit({
      symbol: 'DELETE', children: [{ symbol: 'INSTANCE', value: inst }],
    }));
    expect(del.symbol).not.toBe('REFUSAL');
    const after = await send(scope, ask('/NOTE(*<b:BODY>)'));
    expect(kids(after)).toEqual([]);
  });
});

describe('class naming (executor shacl_parser rule)', () => {
  const SETTINGS: Tree = { symbol: 'SHAPE', children: [
    { symbol: 'NAME', value: 'AgentSettings' },
    { symbol: 'CLASS', value: 'we://root' },
    { symbol: 'PROPERTY', children: [
      { symbol: 'NAME', value: 'theme' }, { symbol: 'TYPE', value: 'string' }] },
  ] };
  const HOLDER: Tree = { symbol: 'SHAPE', children: [
    { symbol: 'NAME', value: 'Holder' },
    { symbol: 'RELATION', children: [
      { symbol: 'NAME', value: 'settings' }, { symbol: 'SHAPE', value: 'AgentSettings' }] },
  ] };

  test('a shape with a CLASS binding installs under <classLocal>Shape and keeps its spec NAME', async () => {
    const { shared, port, scope } = await setup();
    const r = await send(scope, { symbol: 'EMIT', children: [
      { symbol: 'CREATE', children: [SETTINGS] }, { symbol: 'CREATE', children: [HOLDER] }] });
    expect(r.symbol).not.toBe('REFUSAL');
    const regs = await port.shapes();
    const s = regs.find(x => x.name === 'root')!.shape.toJSON();
    expect(s.node_shape_uri).toBe('spec://AgentSettings__rootShape');
    const h = regs.find(x => x.name === 'Holder')!.shape.toJSON();
    const rel = h.properties.find(p => p.name === 'settings')!;
    expect(rel.target_class_name).toBe('root');
    expect(rel.class).toBe('spec://AgentSettings__rootShape');
    // a second scope discovers the spec NAME back from the registry
    const other = createAd4mScope({ perspective: port, agent: shared.did('alice') });
    const d = JSON.stringify(await send(other, { symbol: 'DESCRIBE' }));
    expect(d).toContain('{"symbol":"NAME","value":"AgentSettings"}');
    expect(d).toContain('{"symbol":"SHAPE","value":"AgentSettings"}');
    expect(d).not.toContain('"value":"root"}');
  });

  test('a shape URI that does not end with <class>Shape is refused', async () => {
    const { port } = await setup();
    await expect(port.registerShapes([{ toJSON: () => ({
      node_shape_uri: 'spec://AgentSettingsShape', target_class: 'we://root', properties: [],
    }) }])).rejects.toThrow();
  });
});

describe('RUN OPEN_TRANSITION MAY_ACCEPT (consensus FROM_ROLE)', () => {
  const MEMBER: Tree = {
    symbol: 'SHAPE', children: [
      { symbol: 'NAME', value: 'Member' },
      { symbol: 'PROPERTY', children: [
        { symbol: 'NAME', value: 'did' }, { symbol: 'TYPE', value: 'string' }, { symbol: 'REQUIRED' }] },
    ],
  };
  const ROLE_FLOW: Tree = {
    symbol: 'FLOW', children: [
      { symbol: 'NAME', value: 'Review' },
      { symbol: 'INPUT_TYPES', value: 'Task' },
      { symbol: 'STATE', children: [
        { symbol: 'NAME', value: 'start' }, { symbol: 'VALUE', value: 0 }] },
      { symbol: 'STATE', children: [
        { symbol: 'NAME', value: 'reviewed' }, { symbol: 'VALUE', value: 1 },
        { symbol: 'CONSENSUS_RULE', children: [
          { symbol: 'N', value: 1 }, { symbol: 'FROM_ROLE', value: '/MEMBER(<did:DID>)' }] }] },
      { symbol: 'TRANSITION', children: [
        { symbol: 'ACTION_NAME', value: 'review' },
        { symbol: 'FROM_STATE', value: 'start' },
        { symbol: 'TO_STATE', value: 'reviewed' }] },
    ],
  };
  const memberGrant = (did: string): Tree =>
    create({ symbol: 'SHAPE', value: 'Member' }, { symbol: 'DID', value: did });
  const ROLE_GRANT_REVOKED = 'ad4m://flow/role_grant_revoked';
  const tombstone = (mid: string, did: string) =>
    ({ data: { source: mid, predicate: ROLE_GRANT_REVOKED, target: did } });

  /** Task + Member shapes, the role-gated flow, one run — returns the run's id. */
  const roleRun = async (scope: ReturnType<typeof createAd4mScope>): Promise<string> => {
    await send(scope, emit(create(TASK_SHAPE), create(MEMBER)));
    expect((await send(scope, emit(create(ROLE_FLOW)))).symbol).toBe('RECEIPT');
    const task = receiptId(await send(scope, emit(create(
      { symbol: 'SHAPE', value: 'Task' }, { symbol: 'TITLE', value: 'x' }))));
    return receiptId(await send(scope, emit(create(
      { symbol: 'RUN', children: [
        { symbol: 'FLOW', value: 'Review' }, { symbol: 'INSTANCE', value: task }] }))));
  };
  /** A foreign-installed flow (not through EMIT): its consensusRule's fromRole is `mq` verbatim. */
  const handFlow = async (port: { addFlow(n: string, f: unknown): Promise<unknown> }, name: string, mq: ModelQueryJson): Promise<void> => {
    await port.addFlow(name, flowDefToFlow(
      {
        name, inputTypes: ['Task'],
        states: [
          { name: 'start', value: 0 },
          // the marker makes flowDefToFlow consult guards.roles for the stored query
          { name: 'reviewed', value: 1, consensus: { n: 1, fromRole: '<role>' } },
        ],
        transitions: [{ actionName: 'review', fromState: 'start', toState: 'reviewed' }],
      },
      'spec://',
      { roles: new Map([['reviewed', mq]]) },
    ));
  };
  const handRun = async (
    scope: ReturnType<typeof createAd4mScope>, port: { addFlow(n: string, f: unknown): Promise<unknown> },
    name: string, mq: ModelQueryJson,
  ): Promise<string> => {
    await send(scope, emit(create(TASK_SHAPE), create(MEMBER)));
    await handFlow(port, name, mq);
    const task = receiptId(await send(scope, emit(create(
      { symbol: 'SHAPE', value: 'Task' }, { symbol: 'TITLE', value: 'x' }))));
    return receiptId(await send(scope, emit(create(
      { symbol: 'RUN', children: [
        { symbol: 'FLOW', value: name }, { symbol: 'INSTANCE', value: task }] }))));
  };
  /** The first RUN match's captured OPEN_TRANSITION children. */
  const openTransitions = (matches: Tree): Tree[] => {
    const match = kids(matches).find(c => c.symbol === 'MATCH');
    const cap = kids(match ?? { symbol: '' }).find(c => c.symbol === 't');
    return kids(cap ?? { symbol: '' }).filter(c => c.symbol === 'OPEN_TRANSITION');
  };
  const mayAccept = (ot: Tree): boolean => kids(ot).some(c => c.symbol === 'MAY_ACCEPT');
  const runAsk = (scope: ReturnType<typeof createAd4mScope>) =>
    send(scope, ask('/RUN(*<t:OPEN_TRANSITION>)'));

  test('a revoked holder may not accept; a granted one may', async () => {
    const { shared, scope } = await setup();
    await roleRun(scope);
    // no grants yet — MAY_ACCEPT is absent, not merely false
    let ots = openTransitions(await runAsk(scope));
    expect(ots.length).toBe(1);
    expect(mayAccept(ots[0])).toBe(false);

    const mid = receiptId(await send(scope, emit(memberGrant(shared.did('alice')))));
    ots = openTransitions(await runAsk(scope));
    expect(mayAccept(ots[0])).toBe(true);

    // the executor's revocation: a signed tombstone naming the DID — the
    // grant stays in the graph but its window is closed (monotonic.rs:108)
    await shared.addLink(tombstone(mid, shared.did('alice')));
    ots = openTransitions(await runAsk(scope));
    expect(ots.length).toBe(1);
    expect(mayAccept(ots[0])).toBe(false);
  });

  test('another holder does not open MAY_ACCEPT for this agent', async () => {
    const { shared, scope } = await setup({ parties: ['bob'] });
    await roleRun(scope);
    await send(scope, emit(memberGrant(shared.did('bob'))));
    const ots = openTransitions(await runAsk(scope));
    expect(mayAccept(ots[0])).toBe(false);
  });

  test('a role that cannot discriminate between DIDs may not accept', async () => {
    const { shared, port, scope } = await setup({ parties: ['bob'] });
    // {className, where} references neither didProperty nor $did
    await handRun(scope, port, 'Blind', { className: 'Member', where: {} });
    await send(scope, emit(memberGrant(shared.did('bob'))));
    const ots = openTransitions(await runAsk(scope));
    expect(ots.length).toBe(1);
    expect(mayAccept(ots[0])).toBe(false);
  });

  test('a role clause that is not a ModelQuery may not accept', async () => {
    const { port, scope } = await setup();
    if (REAL) {
      // The executor validates `consensusRule` at addFlow — a garbled rule
      // never lands, let alone reaches the adapter's role judgement.
      await expect(handFlow(port, 'Garbled', 'garbage' as unknown as ModelQueryJson))
        .rejects.toThrow(/consensusRule|refused/i);
      return;
    }
    await handRun(scope, port, 'Garbled', 'garbage' as unknown as ModelQueryJson);
    const ots = openTransitions(await runAsk(scope));
    expect(ots.length).toBe(1);
    expect(mayAccept(ots[0])).toBe(false);
  });

  test('a role on an unregistered class may not accept', async () => {
    const { port, scope } = await setup();
    await handRun(scope, port, 'Ghosted', { className: 'Ghost', didProperty: 'did' });
    const ots = openTransitions(await runAsk(scope));
    expect(ots.length).toBe(1);
    expect(mayAccept(ots[0])).toBe(false);
  });

  test('a LIVE RUN ask re-answers when a role grant lands', async () => {
    const { shared, scope } = await setup();
    await roleRun(scope);
    const first = await send(scope, liveAsk('/RUN(*<t:OPEN_TRANSITION>)'));
    expect(first.symbol).toBe('MATCHES');
    expect(mayAccept(openTransitions(first)[0])).toBe(false);
    const handle = String(get(first, 'HANDLE'));
    const pushes: Tree[] = [];
    scope.on(handle, x => pushes.push(x));

    await send(scope, emit(memberGrant(shared.did('alice'))));
    await shared.waitFor(() => pushes.length > 0, 'live RUN re-answer');
    const last = pushes.at(-1);
    expect(last?.symbol).toBe('MATCHES');
    expect(mayAccept(openTransitions(last!)[0])).toBe(true);
  });

  test('a LIVE RUN ask re-answers when a role grant is revoked', async () => {
    const { shared, scope } = await setup();
    await roleRun(scope);
    const mid = receiptId(await send(scope, emit(memberGrant(shared.did('alice')))));
    const first = await send(scope, liveAsk('/RUN(*<t:OPEN_TRANSITION>)'));
    expect(mayAccept(openTransitions(first)[0])).toBe(true);
    const handle = String(get(first, 'HANDLE'));
    const pushes: Tree[] = [];
    scope.on(handle, x => pushes.push(x));

    await shared.addLink(tombstone(mid, shared.did('alice')));
    await shared.waitFor(() => pushes.length > 0, 'live RUN re-answer');
    const last = pushes.at(-1);
    expect(last?.symbol).toBe('MATCHES');
    expect(mayAccept(openTransitions(last!)[0])).toBe(false);
  });

  test('a LIVE RUN ask watches the role of a run that starts later', async () => {
    const { shared, port, scope } = await setup();
    const classes: unknown[] = [];
    const wport = wrapSubscribe(port, (orig, uuid, q, opts) => {
      if ('className' in q) classes.push(q.className);
      return orig(uuid, q, opts as never);
    });
    const wscope = createAd4mScope({ perspective: wport, agent: shared.did('alice') });
    const first = await send(wscope, liveAsk('/RUN(*<t:OPEN_TRANSITION>)'));
    const pushes: Tree[] = [];
    wscope.on(String(get(first, 'HANDLE')), x => pushes.push(x));
    expect(classes).not.toContain('Member');
    await roleRun(wscope);
    await shared.waitFor(() => pushes.length > 0, 'live RUN re-answer');
    expect(classes.filter(c => c === 'Member')).toHaveLength(1);
    expect(mayAccept(openTransitions(pushes.at(-1)!)[0])).toBe(false);
  });

  test('an unreadable consensus rule, and a role on the whole flow, gate the state', () => {
    const rule = (state: string | undefined, flow?: string): Tree | undefined => {
      const built = flowDefToFlow({
        name: 'F', inputTypes: ['Task'], transitions: [], states: [{ name: 'done', value: 1 }],
      }, 'spec://');
      const links = built.toLinks();
      const uri = links.find(l => l.predicate === 'ad4m://hasState')!.target;
      const link = (source: string, json: string) => ({
        source, predicate: 'ad4m://consensusRule', target: `literal:string:${encodeURIComponent(json)}`,
      });
      if (state !== undefined) links.push(link(uri, state));
      if (flow !== undefined) links.push(link(built.flowUri, flow));
      const tree = linksToFlowTree(built.flowUri, links);
      const st = kids(tree).find(c => c.symbol === 'STATE')!;
      return kids(st).find(c => c.symbol === 'CONSENSUS_RULE');
    };
    const role = '{"n":2,"fromRole":{"className":"Member","didProperty":"did"}}';
    for (const bad of ['{', '{}', 'null', '{"n":0}', '{"ratio":{"num":1,"den":2}}']) {
      expect(String(get(rule(bad)!, 'FROM_ROLE')), bad).toContain('unreadable');
      expect(String(get(rule(bad, role)!, 'FROM_ROLE')), bad).toContain('unreadable');
    }
    expect(get(rule(undefined, role)!, 'N')).toBe(2);
    expect(String(get(rule(undefined, role)!, 'FROM_ROLE'))).toContain('Member');
    expect(get(rule('{"n":1}', role)!, 'FROM_ROLE')).toBeUndefined();
    expect(rule(undefined)).toBeUndefined();
  });

  test('a LIVE RUN ask is refused when a gated role class cannot be watched', async () => {
    const { shared, port, scope } = await setup();
    await roleRun(scope);
    const wport = wrapSubscribe(port, (orig, uuid, q, opts) => {
      if ('className' in q && q.className === 'Member') return Promise.reject(new Error('no such subscription'));
      return orig(uuid, q, opts as never);
    });
    const wscope = createAd4mScope({ perspective: wport, agent: shared.did('alice') });
    expect((await send(wscope, liveAsk('/RUN(*<t:OPEN_TRANSITION>)'))).symbol).toBe('REFUSAL');
  });
});

describe('ORDERED relations', () => {
  const list = (ordered: boolean): Tree => ({ symbol: 'SHAPE', children: [
    { symbol: 'NAME', value: 'List' },
    { symbol: 'RELATION', children: [
      { symbol: 'NAME', value: 'items' }, { symbol: 'MANY' },
      ...(ordered ? [{ symbol: 'ORDERED' }] : [])] },
  ] });
  const items = async (scope: ReturnType<typeof createAd4mScope>, id: string): Promise<string[]> => {
    const m = await send(scope, ask('/LIST(*<i:ITEMS>)'));
    const match = kids(m).find(x => kids(x).some(c => c.symbol === 'INSTANCE' && c.value === id))
      ?? kids(m).find(x => x.value === id);
    const cap = kids(match!).find(c => c.symbol === 'i');
    return kids(cap!).map(c => String(c.value));
  };
  const members = ['x://k3', 'x://k1', 'x://k2'];

  test('ORDERED installs a hidden order statement and round-trips through DESCRIBE', async () => {
    const { shared, port, scope } = await setup();
    await send(scope, emit(create(list(true))));
    const json = (await port.shapes())[0].shape.toJSON();
    expect(json.properties.map(p => p.name)).toContain('items__order');
    const other = createAd4mScope({ perspective: port, agent: shared.did('alice') });
    expect(JSON.stringify(await send(other, { symbol: 'DESCRIBE' }))).toContain('{"symbol":"ORDERED"}');
  });

  test('an ORDERED relation reads back in written order, on create and on a whole-list set', async () => {
    const { scope } = await setup();
    await send(scope, emit(create(list(true))));
    const id = receiptId(await send(scope, emit(create({ symbol: 'SHAPE', value: 'List' },
      ...members.map(m => ({ symbol: 'ITEMS', value: m }))))));
    expect(await items(scope, id)).toEqual(members);
    await send(scope, emit({ symbol: 'UPDATE', children: [{ symbol: 'INSTANCE', value: id },
      { symbol: 'REMOVE', children: [{ symbol: 'ITEMS' }] },
      { symbol: 'ADD', children: ['x://k2', 'x://k3', 'x://k1'].map(m => ({ symbol: 'ITEMS', value: m })) }] }));
    expect(await items(scope, id)).toEqual(['x://k2', 'x://k3', 'x://k1']);
    // ADD appends, REMOVE drops, over the stored order
    await send(scope, emit({ symbol: 'UPDATE', children: [{ symbol: 'INSTANCE', value: id },
      { symbol: 'REMOVE', children: [{ symbol: 'ITEMS', value: 'x://k3' }] },
      { symbol: 'ADD', children: [{ symbol: 'ITEMS', value: 'x://k0' }] }] }));
    expect(await items(scope, id)).toEqual(['x://k2', 'x://k1', 'x://k0']);
    const d = JSON.stringify(await send(scope, { symbol: 'DESCRIBE' }));
    expect(d).not.toContain('items__order');
  });

  test.skipIf(REAL)('without ORDERED, members written together have no written order (the fake sorts ties)', async () => {
    const { scope } = await setup();
    // fake-only: the assertion pins the FAKE's tie order; the executor's
    // order over one commit is its own (and is the subject of a report note)
    await send(scope, emit(create(list(false))));
    const id = receiptId(await send(scope, emit(create({ symbol: 'SHAPE', value: 'List' },
      ...members.map(m => ({ symbol: 'ITEMS', value: m }))))));
    expect(await items(scope, id)).toEqual(['x://k1', 'x://k2', 'x://k3']);
  });

  test('ORDERED without MANY is refused', async () => {
    const { scope } = await setup();
    const r = await send(scope, emit(create({ symbol: 'SHAPE', children: [
      { symbol: 'NAME', value: 'One' },
      { symbol: 'RELATION', children: [{ symbol: 'NAME', value: 'it' }, { symbol: 'ORDERED' }] }] })));
    expect(JSON.stringify(r)).toContain('ORDERED needs MANY');
  });
});
