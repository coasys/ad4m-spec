/**
 * server-sync.test.ts — opt-in: TWO replicas of the real
 * server-link-language bundle, two did:key agents, one real
 * link-server spawned on 127.0.0.1 on a free port.
 *
 *   SLL_BUNDLE=/path/to/bundle.js LINK_SERVER_DIR=/path/to/ad4m/link-server \
 *     npx vitest run packages/language-bridge/test/server-sync.test.ts
 *
 * The language is the real one, unchanged: `server-sync-harness.ts`
 * patches only the `ad4m:host` import, the SERVER_URL/UID template
 * variables and the `new WebSocket` call in the loaded source, and
 * serves the host side itself — storage in a Map, signing and
 * sealed-box opening over node:crypto, fetch and WebSocket real.
 *
 * The server is the real link-server run from source — a generated
 * `buildServer` wrapper under `node --import tsx`, in the shape of its
 * own test helper, with the per-IP / per-JWT rate limits lifted (a
 * suite of ~20 polling replicas on one loopback IP otherwise trips
 * 429s). Not a stand-in: real auth, real OR-Set, real key
 * distribution, real pushes.
 */

import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import {
  describe, test, expect, beforeAll, afterAll, afterEach, vi,
} from 'vitest';
import { t, isRefusal, matchList, matchAddress, matchCapture, handleOf, receiptIds } from '@ad4m-spec/core';
import {
  createLinkLanguageScope,
  type LinkLanguagePort, type LinkLanguageScope, type LinkReplica,
  type PerspectiveDiff,
} from '../src/index.js';
import {
  makeAgent, startLinkServer, loadReplica, partitionReplica, releaseReplica,
  waitFor, type LinkServerHandle, type Replica, type TestAgent,
} from './server-sync-harness.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const BUNDLE = process.env.SLL_BUNDLE;
const SERVER_DIR = process.env.LINK_SERVER_DIR;
const RUN = BUNDLE !== undefined && SERVER_DIR !== undefined;

const TASK_SHAPE = t('SHAPE', undefined,
  t('NAME', 'Task'),
  t('PROPERTY', undefined, t('NAME', 'title'), t('TYPE', 'string'), t('REQUIRED')),
  t('PROPERTY', undefined, t('NAME', 'status'), t('TYPE', 'string')));

// ---- helpers ----

function replicaOf(scope: LinkLanguageScope): LinkReplica {
  return (scope as unknown as { replica: LinkReplica }).replica;
}

/** The replica's whole link set — the strongest convergence check the
 *  bridge can state: identical keys, whatever the arrival order. */
function linkSetOf(scope: LinkLanguageScope): string[] {
  return [...replicaOf(scope).pool.links.keys()].sort();
}

async function ask(scope: LinkLanguageScope, pattern: string) {
  return scope.send(t('ASK', undefined, t('PATTERN', pattern)));
}

function matches(answer: unknown) {
  expect(isRefusal(answer as never)).toBe(false);
  return matchList(answer as never);
}

async function taskCount(scope: LinkLanguageScope): Promise<number | undefined> {
  const ans = await ask(scope, '/TASK');
  if (isRefusal(ans)) return undefined;
  return matchList(ans).length;
}

/** Committing an empty diff: an unkeyed member throws the key-ring
 *  error; a ready one reaches the server and gets its 400 for a
 *  no-change commit. A 401/session error is transient auth, not
 *  readiness — it retries. The probe writes nothing either way. */
async function keyRingReady(port: LinkLanguagePort): Promise<boolean> {
  try {
    await port.commit({ additions: [], removals: [] });
    return true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return !/no room key|cannot commit|key ring|401|session|unauthorized|not configured/i.test(msg);
  }
}

interface Pair {
  alice: TestAgent; bob: TestAgent;
  A: Replica; B: Replica;
  scopeA: LinkLanguageScope; scopeB: LinkLanguageScope;
}

describe.skipIf(!RUN)('server-link-language: two replicas over a real link-server', () => {
  let server: LinkServerHandle;
  let bundleText = '';
  let seq = 0;
  const liveReplicas: Replica[] = [];

  beforeAll(async () => {
    bundleText = readFileSync(BUNDLE!, 'utf8');
    server = await startLinkServer(SERVER_DIR!);
  });

  afterAll(async () => {
    for (const r of liveReplicas.splice(0)) {
      try { await r.mod.teardown?.(); } catch { /* down already */ }
    }
    await server?.stop();
  });

  afterEach(async () => {
    for (const r of liveReplicas.splice(0)) {
      try { await r.mod.teardown?.(); } catch { /* down already */ }
    }
  });

  async function replica(
    agent: TestAgent, roomId: string,
    scopeOpts: { mint?: () => string } = {},
  ): Promise<Replica & { scope: LinkLanguageScope }> {
    const r = await loadReplica(bundleText, {
      id: `r${seq++}`, agent, serverUrl: server.url, roomId,
    });
    liveReplicas.push(r);
    // the scope subscribes before init: the executor wires its sinks the
    // same way — diffs emitted during init's catch-up must land in it
    const scope = createLinkLanguageScope({
      agent: agent.did, port: r.port,
      ...(scopeOpts.mint !== undefined ? { mint: scopeOpts.mint } : {}),
    }) as LinkLanguageScope;
    await r.mod.init?.();
    return { ...r, scope };
  }

  /** Drives pulls on both ports until both key rings are ready — the
   *  member's grant lands through the holder's post-sync sweep — and
   *  both sockets are authed and see each other online. */
  async function waitReady(a: LinkLanguagePort, b: LinkLanguagePort, didA: string, didB: string) {
    await waitFor(async () => {
      try { await a.sync?.(); } catch { /* transient */ }
      try { await b.sync?.(); } catch { /* transient */ }
      return (await keyRingReady(a)) && (await keyRingReady(b)) ? true : undefined;
    }, 60_000);
    await waitFor(async () => {
      const [ra, rb] = await Promise.all([
        Promise.resolve(a.peersRemote?.() ?? []).catch(() => [] as string[]),
        Promise.resolve(b.peersRemote?.() ?? []).catch(() => [] as string[]),
      ]);
      return ra?.includes(didB) && rb?.includes(didA) ? true : undefined;
    }, 60_000);
  }

  async function bootPair(
    roomId: string,
    opts: { mintA?: () => string; mintB?: () => string } = {},
  ): Promise<Pair> {
    const alice = makeAgent();
    const bob = makeAgent();
    const A = await replica(alice, roomId, { ...(opts.mintA !== undefined ? { mint: opts.mintA } : {}) });
    const B = await replica(bob, roomId, { ...(opts.mintB !== undefined ? { mint: opts.mintB } : {}) });
    await waitReady(A.port, B.port, alice.did, bob.did);
    return { alice, bob, A, B, scopeA: A.scope, scopeB: B.scope };
  }

  /** Installs the Task shape on A and waits until B's DESCRIBE carries
   *  it — B can only write instances once the shape links arrived. */
  async function installTaskShape(p: Pair): Promise<void> {
    const r = await p.scopeA.send(t('EMIT', undefined, t('CREATE', undefined, TASK_SHAPE)));
    expect(isRefusal(r)).toBe(false);
    await waitFor(async () => {
      const d = await p.scopeB.send(t('DESCRIBE'));
      return JSON.stringify(d).includes('"Task"') ? true : undefined;
    });
  }

  // ---- the port ----

  test('the port maps the module — capabilities match the language', async () => {
    const { A } = await bootPair(randomUUID());
    const port = A.port;
    expect(typeof port.commit).toBe('function');
    expect(typeof port.sync).toBe('function');
    expect(typeof port.render).toBe('function');
    expect(typeof port.currentRevision).toBe('function');
    expect(typeof port.missing).toBe('function');
    expect(typeof port.peersSetLocal).toBe('function');
    expect(typeof port.peersRemote).toBe('function');
    expect(typeof port.sendSignal).toBe('function');
    expect(typeof port.sendBroadcast).toBe('function');
    // server-link-language delivers inbound signals through the
    // emitTelepresenceSignal host import — a language with no
    // telepresenceRegisterSignalCallback still receives them
    expect(typeof port.onTelepresenceSignal).toBe('function');
    expect(typeof port.setOnlineStatus).toBe('function');
    expect(typeof port.getOnlineAgents).toBe('function');
    expect(typeof port.onDiff).toBe('function');
  });

  // ---- the required coverage ----

  test('create on A, read on B; update; delete — the sets converge', async () => {
    const p = await bootPair(randomUUID());
    await installTaskShape(p);

    const r = await p.scopeA.send(t('EMIT', undefined,
      t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', 'write spec'), t('STATUS', 'open'))));
    const addr = receiptIds(r)[0]!;
    expect(addr).toBeTruthy();

    // the diff rides the WS push into B's pool
    await waitFor(async () => (await taskCount(p.scopeB)) === 1 || undefined);
    expect(matches(await ask(p.scopeB, '/TASK')).map(m => matchAddress(m))).toEqual([addr]);

    await p.scopeA.send(t('EMIT', undefined,
      t('UPDATE', undefined, t('INSTANCE', addr), t('SET', undefined, t('STATUS', 'done')))));
    await waitFor(async () => {
      const ms = matches(await ask(p.scopeB, '/TASK(*<s:STATUS>)'));
      return (matchCapture(ms[0]!, 's')?.children?.[0]?.value === 'done') || undefined;
    });

    await p.scopeA.send(t('EMIT', undefined,
      t('DELETE', undefined, t('INSTANCE', addr))));
    await waitFor(async () => (await taskCount(p.scopeB)) === 0 || undefined);

    expect(linkSetOf(p.scopeA)).toEqual(linkSetOf(p.scopeB));
  });

  test('LIVE on B fires when A writes', async () => {
    const p = await bootPair(randomUUID());
    await installTaskShape(p);

    const live = await p.scopeB.send(t('ASK', undefined, t('PATTERN', '/TASK'), t('LIVE')));
    const handle = handleOf(live)!;
    expect(handle).toBeTruthy();
    const got: unknown[] = [];
    p.scopeB.on(handle, answer => { got.push(answer); });

    const r = await p.scopeA.send(t('EMIT', undefined,
      t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', 'push me'))));
    const addr = receiptIds(r)[0]!;

    await waitFor(() => got.length > 0 || undefined);
    expect(matches(got[0]).map(m => matchAddress(m))).toEqual([addr]);
  });

  test('concurrent edits on both replicas — both links coexist, pools converge', async () => {
    const p = await bootPair(randomUUID());
    await installTaskShape(p);
    const r = await p.scopeA.send(t('EMIT', undefined,
      t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', 't'))));
    const addr = receiptIds(r)[0]!;
    await waitFor(async () => (await taskCount(p.scopeB)) === 1 || undefined);

    await Promise.all([
      p.scopeA.send(t('EMIT', undefined, t('UPDATE', undefined, t('INSTANCE', addr),
        t('SET', undefined, t('STATUS', 'alice-says'))))),
      p.scopeB.send(t('EMIT', undefined, t('UPDATE', undefined, t('INSTANCE', addr),
        t('SET', undefined, t('STATUS', 'bob-says'))))),
    ]);

    for (const scope of [p.scopeA, p.scopeB]) {
      await waitFor(async () => {
        const ms = matches(await ask(scope, '/TASK(*<s:STATUS>)'));
        const statuses = (matchCapture(ms[0]!, 's')?.children ?? []).map(c => c.value);
        return (statuses.includes('alice-says') && statuses.includes('bob-says')) || undefined;
      });
      const ms = matches(await ask(scope, '/TASK(*<s:STATUS>)'));
      const by = (matchCapture(ms[0]!, 's')?.children ?? [])
        .map(c => ({ v: c.value, a: c.provenance?.author }));
      expect(by).toContainEqual({ v: 'alice-says', a: p.alice.did });
      expect(by).toContainEqual({ v: 'bob-says', a: p.bob.did });
    }
    expect(linkSetOf(p.scopeA)).toEqual(linkSetOf(p.scopeB));
  });

  test('late join: a third replica renders the room and converges', async () => {
    const roomId = randomUUID();
    const p = await bootPair(roomId);
    await installTaskShape(p);
    const r = await p.scopeA.send(t('EMIT', undefined,
      t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', 'old news'))));
    const addr = receiptIds(r)[0]!;
    await waitFor(async () => (await taskCount(p.scopeB)) === 1 || undefined);

    const carol = makeAgent();
    const C = await replica(carol, roomId);
    const scopeC = C.scope;
    await waitFor(async () => {
      try { await p.A.port.sync?.(); } catch { /* transient */ }
      try { await C.port.sync?.(); } catch { /* transient */ }
      return (await keyRingReady(C.port)) ? true : undefined;
    }, 60_000);
    await waitFor(async () => (await taskCount(scopeC)) === 1 || undefined);
    expect(matches(await ask(scopeC, '/TASK')).map(m => matchAddress(m))).toEqual([addr]);
    // and DESCRIBE sees the shape too
    expect(JSON.stringify(await scopeC.send(t('DESCRIBE')))).toContain('"Task"');
    expect(linkSetOf(scopeC)).toEqual(linkSetOf(p.scopeA));
  });

  test('disconnect, edits on both sides, reconnect — the gap heals', async () => {
    const p = await bootPair(randomUUID());
    await installTaskShape(p);

    // partition B: its live socket closes and every reconnect lands on
    // a socket that never opens
    await partitionReplica(p.B.host);

    // A commits — the server's push for B lands on the dead channel
    await p.scopeA.send(t('EMIT', undefined,
      t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', 'while B was down'))));
    // B commits too — the wire is HTTP; only the push channel is dead
    const rb = await p.scopeB.send(t('EMIT', undefined,
      t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', 'from a partitioned B'))));
    const addrB = receiptIds(rb)[0]!;

    // A got B's commit (her socket is live); B missed A's push — his
    // pool holds only the task he committed while partitioned
    await waitFor(async () => {
      const ms = matches(await ask(p.scopeA, '/TASK'));
      return ms.some(m => matchAddress(m) === addrB) || undefined;
    });
    expect(matches(await ask(p.scopeB, '/TASK')).map(m => matchAddress(m))).toEqual([addrB]);

    // heal: the reconnect's catch-up pull carries the missed entry
    releaseReplica(p.B.host);
    await waitFor(async () => (await taskCount(p.scopeB)) === 2 || undefined, 60_000);
    const healed = matches(await ask(p.scopeB, '/TASK')).map(m => matchAddress(m));
    expect(healed).toHaveLength(2);
    expect(healed).toContain(addrB);
    expect(linkSetOf(p.scopeA)).toEqual(linkSetOf(p.scopeB));
  });

  test('duplicate diffs: a resent commit appends nothing; a re-delivered diff lands once', async () => {
    const p = await bootPair(randomUUID());
    await installTaskShape(p);

    const live = await p.scopeB.send(t('ASK', undefined, t('PATTERN', '/TASK'), t('LIVE')));
    const handle = handleOf(live)!;
    const got: unknown[] = [];
    p.scopeB.on(handle, answer => { got.push(answer); });

    const r = await p.scopeA.send(t('EMIT', undefined,
      t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', 'x'))));
    const addr = receiptIds(r)[0]!;
    await waitFor(() => got.length > 0 || undefined);
    expect(got).toHaveLength(1);

    // wire-level: the same diff committed again — the OR-Set folds it
    // to a no-op, the server appends no entry and pushes nothing.
    // (Watched on B: pushes exclude the committer, but /sync returns
    // all entries since the cursor — including one's own — so the room
    // revision is the honest "nothing appended" signal.)
    const pushed: PerspectiveDiff = p.B.host.emittedDiffs[p.B.host.emittedDiffs.length - 1]!;
    await p.B.port.sync?.();
    const rev0 = await p.B.port.currentRevision?.();
    const emittedBefore = p.B.host.emittedDiffs.length;
    await p.B.port.commit(pushed);
    await p.B.port.sync?.();
    const rev1 = await p.B.port.currentRevision?.();
    expect(rev1).toBe(rev0);
    expect(p.B.host.emittedDiffs.length).toBe(emittedBefore);

    // host-level: re-delivering the same pushed diff changes no state
    p.B.host.emitPerspectiveDiff!(pushed);
    p.B.host.emitPerspectiveDiff!(pushed);
    expect(got).toHaveLength(1);
    expect(await taskCount(p.scopeB)).toBe(1);
    expect(matches(await ask(p.scopeB, '/TASK')).map(m => matchAddress(m))).toEqual([addr]);
    expect(linkSetOf(p.scopeA)).toEqual(linkSetOf(p.scopeB));
  });

  test('telepresence: broadcast and directed signals over the real wire', async () => {
    const p = await bootPair(randomUUID());
    const bobGot: unknown[] = [];
    const aliceGot: unknown[] = [];
    p.scopeB.on('signal:presence', a => { bobGot.push(a); });
    p.scopeB.on('signal:dm', a => { bobGot.push(a); });
    p.scopeA.on('signal:dm', a => { aliceGot.push(a); });

    const r1 = await p.scopeA.send(t('SIGNAL', undefined,
      t('TAG', 'presence'), t('PAYLOAD', undefined, t('ONLINE', true))));
    expect(isRefusal(r1)).toBe(false);
    await waitFor(() => bobGot.length > 0 || undefined);
    expect((bobGot[0] as { provenance?: { author?: string } }).provenance?.author).toBe(p.alice.did);

    const r2 = await p.scopeA.send(t('SIGNAL', undefined,
      t('TAG', 'dm'), t('TO', p.bob.did), t('PAYLOAD', undefined, t('PING'))));
    expect(isRefusal(r2)).toBe(false);
    await waitFor(() => bobGot.length === 2 || undefined);
    // the directed signal went only to bob's replica
    expect(aliceGot).toHaveLength(0);
  });

  test('mem://<n> collision: two replicas mint the same address — one merged record', async () => {
    // smallest-free minting, as the known gap describes: each replica
    // counts up from 1 over its own pool
    let nA = 0, nB = 0;
    const p = await bootPair(randomUUID(), {
      mintA: () => `mem://${++nA}`, mintB: () => `mem://${++nB}`,
    });
    await installTaskShape(p);

    // B stops applying inbound diffs — alice's minted address stays
    // invisible to bob's planner
    p.B.host.gateDiffs = true;
    const ra = await p.scopeA.send(t('EMIT', undefined,
      t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', 'alice title'))));
    const addrA = receiptIds(ra)[0]!;
    expect(addrA).toBe('mem://1');
    await waitFor(() => p.B.host.gatedDiffs.length > 0 || undefined);

    const rb = await p.scopeB.send(t('EMIT', undefined,
      t('CREATE', undefined, t('SHAPE', 'Task'), t('TITLE', 'bob title'))));
    const addrB = receiptIds(rb)[0]!;
    expect(addrB).toBe('mem://1'); // the collision, over the real wire

    // deliver what was gated: the two mints meet under one source
    p.B.host.gateDiffs = false;
    for (const d of p.B.host.gatedDiffs.splice(0)) p.B.host.emitPerspectiveDiff!(d);

    for (const scope of [p.scopeA, p.scopeB]) {
      await waitFor(async () => {
        const ms = matches(await ask(scope, '/TASK(*<t:TITLE>)'));
        const titles = (matchCapture(ms[0]!, 't')?.children ?? []).map(c => c.value);
        return (ms.length === 1
          && matchAddress(ms[0]!) === 'mem://1'
          && titles.includes('alice title')
          && titles.includes('bob title')) || undefined;
      });
    }
    // one record, both titles — the collision merged the two creates
    // instead of yielding two records
    expect(linkSetOf(p.scopeA)).toEqual(linkSetOf(p.scopeB));
  });
});
