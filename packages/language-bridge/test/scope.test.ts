/**
 * scope.test.ts — two agents on one shared link set: an in-memory link
 * language per agent, both joined to one room. Exercises the bridge end
 * to end: EMIT -> commit -> room -> emitPerspectiveDiff -> remote pool.
 */

import { describe, test, expect } from 'vitest';
import {
  type Tree, t, child, get,
  isRefusal, matchList, matchAddress, matchCapture, handleOf, receiptIds,
} from '@ad4m-spec/core';
import {
  createLinkLanguageScope, portFromModule,
  LinkLanguageRoom, InMemoryLinkLanguage,
  type LinkLanguagePort,
  type LinkLanguageScope,
  type LinkLanguageScopeOptions,
} from '../src/index.js';
import type { PerspectiveDiff } from '../src/link-language.js';

const ALICE = 'did:test:alice';
const BOB = 'did:test:bob';

const TASK_SHAPE = t('SHAPE', undefined,
  t('NAME', 'Task'),
  t('PROPERTY', undefined, t('NAME', 'title'), t('TYPE', 'string'), t('REQUIRED')),
  t('PROPERTY', undefined, t('NAME', 'status'), t('TYPE', 'string')),
  t('RELATION', undefined, t('NAME', 'comments'), t('SHAPE', 'Comment'), t('MANY')));

const COMMENT_SHAPE = t('SHAPE', undefined,
  t('NAME', 'Comment'),
  t('PROPERTY', undefined, t('NAME', 'body'), t('TYPE', 'string'), t('REQUIRED')));

function connect(room: LinkLanguageRoom, agent: string, opts: Partial<LinkLanguageScopeOptions> = {}) {
  const lang = new InMemoryLinkLanguage(room, agent);
  const { port, emitPerspectiveDiff } = portFromModule(lang);
  lang.setEmitter(emitPerspectiveDiff);
  const scope = createLinkLanguageScope({ agent, port, ...opts }) as LinkLanguageScope;
  return { lang, port, scope };
}

function askAll(scope: LinkLanguageScope, pattern: string) {
  return scope.send(t('ASK', undefined, t('PATTERN', pattern)));
}

function askMatches(answer: Tree) {
  expect(isRefusal(answer)).toBe(false);
  return matchList(answer);
}

describe('link-language scope, two agents', () => {
  test('create on alice -> bob reads it through the link store', async () => {
    const room = new LinkLanguageRoom();
    const a = connect(room, ALICE);
    const b = connect(room, BOB);

    await a.scope.send(t('EMIT', undefined, t('CREATE', undefined, TASK_SHAPE)));
    const r = await a.scope.send(t('EMIT', undefined,
      t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', 'write spec'))));
    const addr = receiptIds(r)[0];
    expect(addr).toBeTruthy();

    const answer = await askAll(b.scope, '/TASK');
    const matches = askMatches(answer);
    expect(matches.map(m => matchAddress(m))).toEqual([addr]);
  });

  test('update + delete propagate; provenance rides the links', async () => {
    const room = new LinkLanguageRoom();
    const a = connect(room, ALICE);
    const b = connect(room, BOB);
    await a.scope.send(t('EMIT', undefined, t('CREATE', undefined, TASK_SHAPE)));
    const r = await a.scope.send(t('EMIT', undefined,
      t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', 't1'), t('STATUS', 'open'))));
    const addr = receiptIds(r)[0];

    await a.scope.send(t('EMIT', undefined,
      t('UPDATE', undefined, t('INSTANCE', addr),
        t('SET', undefined, t('STATUS', 'done')))));
    let answer = await askAll(b.scope, '/TASK(.*,STATUS="done")');
    expect(askMatches(answer)).toHaveLength(1);
    // provenance keeps the link's author/time — the create's provenance
    const match = askMatches(answer)[0];
    const inst = child(match, 'INSTANCE')!;
    expect(inst.provenance?.author).toBe(ALICE);

    await a.scope.send(t('EMIT', undefined, t('DELETE', undefined, t('INSTANCE', addr))));
    answer = await askAll(b.scope, '/TASK');
    expect(askMatches(answer)).toHaveLength(0);
  });

  test('LIVE on bob fires when alice writes', async () => {
    const room = new LinkLanguageRoom();
    const a = connect(room, ALICE);
    const b = connect(room, BOB);
    await a.scope.send(t('EMIT', undefined, t('CREATE', undefined, TASK_SHAPE)));

    const live = await b.scope.send(t('ASK', undefined, t('PATTERN', '/TASK'), t('LIVE')));
    const handle = handleOf(live)!;
    expect(handle).toBeTruthy();

    const got: unknown[] = [];
    b.scope.on(handle, (answer) => { got.push(answer); });

    const r = await a.scope.send(t('EMIT', undefined,
      t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', 'push me'))));
    const addr = receiptIds(r)[0];

    expect(got).toHaveLength(1);
    const matches = matchList(got[0] as never);
    expect(matches.map(m => matchAddress(m))).toEqual([addr]);
  });

  test('concurrent edits: both agents SET one field — both links coexist', async () => {
    const room = new LinkLanguageRoom();
    const a = connect(room, ALICE);
    const b = connect(room, BOB);
    await a.scope.send(t('EMIT', undefined, t('CREATE', undefined, TASK_SHAPE)));
    const r = await a.scope.send(t('EMIT', undefined,
      t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', 't'))));
    const addr = receiptIds(r)[0];

    // both rate the same task — neither removes the other's statement
    await Promise.all([
      a.scope.send(t('EMIT', undefined, t('UPDATE', undefined, t('INSTANCE', addr),
        t('SET', undefined, t('STATUS', 'alice-says'))))),
      b.scope.send(t('EMIT', undefined, t('UPDATE', undefined, t('INSTANCE', addr),
        t('SET', undefined, t('STATUS', 'bob-says'))))),
    ]);

    for (const scope of [a.scope, b.scope]) {
      const answer = await scope.send(t('ASK', undefined,
        t('PATTERN', '/TASK(*<s:STATUS>)')));
      const matches = askMatches(answer);
      expect(matches).toHaveLength(1);
      const statuses = (matchCapture(matches[0], 's')?.children ?? [])
        .map(c => ({ v: c.value, by: c.provenance?.author }));
      expect(statuses).toContainEqual({ v: 'alice-says', by: ALICE });
      expect(statuses).toContainEqual({ v: 'bob-says', by: BOB });
    }
  });

  test('late join through render: a fresh replica sees the whole set', async () => {
    const room = new LinkLanguageRoom();
    const a = connect(room, ALICE);
    await a.scope.send(t('EMIT', undefined, t('CREATE', undefined, TASK_SHAPE)));
    const r = await a.scope.send(t('EMIT', undefined,
      t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', 'old news'))));
    const addr = receiptIds(r)[0];

    // a third replica joins after the writes — render() carries it over
    const c = connect(room, 'did:test:carol');
    const answer = await askAll(c.scope, '/TASK');
    expect(askMatches(answer).map(m => matchAddress(m))).toEqual([addr]);
    // and DESCRIBE sees the shape too
    const desc = await c.scope.send(t('DESCRIBE'));
    const names = JSON.stringify(desc);
    expect(names).toContain('"Task"');
  });

  test('duplicate diffs are once: no extra live push, no double state', async () => {
    const room = new LinkLanguageRoom();
    const a = connect(room, ALICE);
    const b = connect(room, BOB);
    await a.scope.send(t('EMIT', undefined, t('CREATE', undefined, TASK_SHAPE)));

    const live = await b.scope.send(t('ASK', undefined, t('PATTERN', '/TASK'), t('LIVE')));
    const handle = handleOf(live)!;
    const got: unknown[] = [];
    b.scope.on(handle, (answer) => { got.push(answer); });

    const r = await a.scope.send(t('EMIT', undefined,
      t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', 'x'))));
    expect(got).toHaveLength(1);

    // re-deliver alice's committed diff to bob — nothing may move
    const diff: PerspectiveDiff = {
      additions: [...a.lang.room.links.values()].filter(l => l.author === ALICE),
      removals: [],
    };
    b.lang.emitPerspectiveDiff!(diff);
    b.lang.emitPerspectiveDiff!(diff);
    expect(got).toHaveLength(1);
    const answer = await askAll(b.scope, '/TASK');
    expect(askMatches(answer)).toHaveLength(1);
  });

  test('peers and revision surface through the port', async () => {
    const room = new LinkLanguageRoom();
    const a = connect(room, ALICE);
    const b = connect(room, BOB);
    // let the initial pull refresh peers
    await a.scope.send(t('DESCRIBE'));
    await b.scope.send(t('DESCRIBE'));
    await a.scope.send(t('EMIT', undefined, t('CREATE', undefined, TASK_SHAPE)));

    const peers = await a.scope.send(t('ASK', undefined, t('PATTERN', '/PEER')));
    const pmatch = matchList(peers as never);
    expect(pmatch.map(m => get(m, 'INSTANCE'))).toEqual([`peer:${BOB}`]);

    const rev = await a.scope.send(t('ASK', undefined, t('PATTERN', '/REVISION')));
    const rmatch = matchList(rev as never);
    expect(rmatch.length).toBe(1);
    expect(typeof rmatch[0].children?.[0]?.value === 'string'
      || typeof rmatch[0].value === 'string').toBe(true);
  });

  test('telepresence: SIGNAL broadcast and directed, via the language', async () => {
    const room = new LinkLanguageRoom();
    const a = connect(room, ALICE);
    const b = connect(room, BOB);
    const c = connect(room, 'did:test:carol');
    await Promise.all([
      a.scope.send(t('DESCRIBE')), b.scope.send(t('DESCRIBE')), c.scope.send(t('DESCRIBE')),
    ]);

    const bobGot: unknown[] = [];
    const carolGot: unknown[] = [];
    b.scope.on('signal:presence', a_ => { bobGot.push(a_); });
    c.scope.on('signal:presence', a_ => { carolGot.push(a_); });
    c.scope.on('signal:dm', a_ => { carolGot.push(a_); });

    const r1 = await a.scope.send(t('SIGNAL', undefined,
      t('TAG', 'presence'), t('PAYLOAD', undefined, t('ONLINE', true))));
    expect(isRefusal(r1)).toBe(false);
    expect(bobGot).toHaveLength(1);
    expect(carolGot).toHaveLength(1);
    expect((bobGot[0] as { provenance?: { author?: string } }).provenance?.author).toBe(ALICE);

    carolGot.length = 0;
    const r2 = await a.scope.send(t('SIGNAL', undefined,
      t('TAG', 'dm'), t('TO', 'did:test:carol'),
      t('PAYLOAD', undefined, t('PING'))));
    expect(isRefusal(r2)).toBe(false);
    expect(carolGot).toHaveLength(1);
    // bob never subscribed dm — and broadcast would not have reached him on this tag
  });

  test('EMIT on an unknown shape refuses; foreign links land in diagnostics', async () => {
    const room = new LinkLanguageRoom();
    const a = connect(room, ALICE);
    const b = connect(room, BOB);
    await a.scope.send(t('EMIT', undefined, t('CREATE', undefined, TASK_SHAPE)));

    // a foreign link written around the spec encoding — bob's scope
    // reports it, does not hide it
    b.lang.emitPerspectiveDiff!({
      additions: [{
        author: BOB, timestamp: '2026-12-01T00:00:00.000Z',
        data: { source: 'ext://thing', predicate: 'ad4m://type', target: 'ext://UnknownClass' },
        proof: {},
      }],
      removals: [],
    });
    await b.scope.send(t('DESCRIBE'));
    expect(b.scope.diagnostics.dropped.some(d => d.source === 'ext://thing')).toBe(true);
  });

  const newTask = (title: string) => t('EMIT', undefined,
    t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', title)));
  const install = (def: Tree) => t('EMIT', undefined, t('CREATE', undefined, def));

  test('two offline replicas create: two records, not one', async () => {
    const room = new LinkLanguageRoom();
    const a = connect(room, ALICE);
    await a.scope.send(install(TASK_SHAPE));
    const b = connect(room, BOB);
    await b.scope.send(t('DESCRIBE'));
    const online = b.lang.emitPerspectiveDiff!;
    const missed: PerspectiveDiff[] = [];
    b.lang.setEmitter(d => { missed.push(d); });
    await a.scope.send(newTask('from alice'));
    await b.scope.send(newTask('from bob'));
    missed.forEach(online);
    expect(askMatches(await askAll(b.scope, '/TASK'))).toHaveLength(2);
    expect(askMatches(await askAll(a.scope, '/TASK'))).toHaveLength(2);
  });

  test("a peer's link that lands while this agent signs is not removed", async () => {
    const room = new LinkLanguageRoom();
    const a = connect(room, ALICE);
    await a.scope.send(install(TASK_SHAPE));
    let during: (() => Promise<unknown>) | undefined;
    const b = connect(room, BOB, {
      sign: async () => { const f = during; during = undefined; await f?.(); return {}; },
    });
    await b.scope.send(t('DESCRIBE'));
    during = () => a.scope.send(newTask('from alice'));
    await b.scope.send(newTask('from bob'));
    for (const s of [a.scope, b.scope]) {
      expect(askMatches(await askAll(s, '/TASK'))).toHaveLength(2);
    }
  });

  test('two defs of one shape: every replica keeps the same one', async () => {
    const other = t('SHAPE', undefined, t('NAME', 'Task'),
      t('PROPERTY', undefined, t('NAME', 'headline'), t('TYPE', 'string'), t('REQUIRED')));
    const defs: PerspectiveDiff[] = [];
    for (const [agent, def, time] of [[BOB, TASK_SHAPE, 2], [ALICE, other, 3]] as const) {
      const room = new LinkLanguageRoom();
      const one = connect(room, agent, { clock: () => `2026-01-0${time}T00:00:00.000Z` });
      await one.scope.send(install(def));
      defs.push({ additions: [...room.links.values()], removals: [] });
    }
    for (const order of [[0, 1], [1, 0]]) {
      const c = connect(new LinkLanguageRoom(), 'did:test:carol');
      await c.scope.send(t('DESCRIBE'));
      for (const i of order) c.lang.emitPerspectiveDiff!(defs[i]);
      const dna = JSON.stringify(await c.scope.send(t('DESCRIBE')));
      expect(dna).toContain('"title"');
      expect(dna).not.toContain('"headline"');
      expect(c.scope.diagnostics.conflicts).toHaveLength(1);
      // the earlier def leaves: the other one takes over
      c.lang.emitPerspectiveDiff!({ additions: [], removals: defs[0].additions });
      expect(JSON.stringify(await c.scope.send(t('DESCRIBE')))).toContain('"headline"');
      expect(c.scope.diagnostics.conflicts).toHaveLength(0);
    }
  });

  test('a store that cannot be read refuses, it does not answer empty', async () => {
    const room = new LinkLanguageRoom();
    const a = connect(room, ALICE);
    await a.scope.send(install(TASK_SHAPE));
    await a.scope.send(newTask('stored'));
    const lang = new InMemoryLinkLanguage(room, BOB);
    const { port } = portFromModule(lang);
    const render = port.render!;
    let broken = true;
    port.render = async () => { if (broken) throw new Error('disk'); return render(); };
    const b = createLinkLanguageScope({ agent: BOB, port });
    expect(get(await askAll(b, '/TASK'), 'KIND')).toBe('unavailable');
    broken = false;
    expect(askMatches(await askAll(b, '/TASK'))).toHaveLength(1);
  });
});
