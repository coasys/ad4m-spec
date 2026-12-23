/**
 * lane.ts — the two lanes the adapter's tests run in.
 *
 * Default (`npm test`) is the in-memory `FakePerspective` — unchanged.
 * `AD4M_REAL=1` runs the same tests against a real AD4M executor:
 *
 *   AD4M_REAL=1            turns the lane on
 *   AD4M_WORLD=<file>      JSON written by the script that starts the executor:
 *                          { hostPort, adminCredential, storeUrl, storeKey }
 *   AD4M_ROOT=<dir>        a built ad4m checkout: target/release/ad4m-executor and
 *                          target/release/examples/holder (they make the second agents)
 *   AD4M_CLIENT=<file>     its JS client (default: $AD4M_ROOT/core/lib/index.js)
 *   AD4M_URL, AD4M_TOKEN   override the address and the credential of AD4M_WORLD
 *
 * The executor must be a throwaway one: the lane opens its sign-up to anyone.
 *
 * Per test, `setup()` gives a FRESH perspective. A second agent is a
 * hosted tenant of the same executor (`host.join` + `user.loginWithKey`
 * over an identity-store, the recipe of tests/js/helpers/tenants.ts):
 * a real DID signing real proofs — nothing is faked. `did('bob')` is the
 * lane's DID for that party (`did:test:bob` on the default lane).
 *
 * `judgeScope(did)` answers a scope JUDGING as `did` on alice's port —
 * read-only use (CAN): the scope's agent is a judgement parameter, not a
 * signature. Writes by another agent must go through `scopeFor`/`injectLink`
 * which sign as that agent on both lanes.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFileSync, mkdtempSync, rmSync, openSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { createAd4mScope } from '../src/index.js';
import type { Ad4mPerspectivePort, Ad4mPerspectiveClientPort, Subscribed } from '../src/port.js';
import { createSharedFake, FakePerspective, injectLink as fakeInjectLink, type SharedFake } from './fake-perspective.js';

export const REAL = process.env.AD4M_REAL === '1';
/** Why a fake-only test is absent from the real lane. */
export const FAKE_ONLY = 'exercises the in-memory fake itself (its update form, in-flight subscribe hooks, or a signature a real executor cannot produce)';

/** A setting the real lane cannot run without. */
function env(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') throw new Error(`AD4M_REAL=1 needs ${name} (see test/lane.ts)`);
  return v;
}
const executorRoot = (): string => env('AD4M_ROOT');
/** `knownLinkLanguages[0]` of the local-universe seed (seeds/local.json). */
const LOCAL_LINK_LANGUAGE = 'QmzSYwdoLzihJPwM6acZAJbNmMHsjh42Jfytqm6cVTHWjBC5jQ6';
const PASSPHRASE = 'passphrase';
const APP = {
  appName: 'adapter-ad4m-spec', appDesc: 'spec test tenant', appDomain: 'coasys.org',
  capabilities: [{ with: { domain: '*', pointers: ['*'] }, can: ['*'] }],
};

type Scope = ReturnType<typeof createAd4mScope>;

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyClient = any;

/** The per-test shared world: a fresh perspective plus the lane's way of
 *  adding other parties to it. */
export interface LaneShared {
  /** alice's port on this test's perspective. */
  port: Ad4mPerspectivePort;
  /** DID of a named party: `did:test:<name>` on the default lane, the
   *  real DID (executor's or minted tenant's) on the real lane. */
  did(name: string): string;
  /** A scope for a named party on this shared data — on the real lane its
   *  own tenant client and joined perspective (signs as that agent). */
  scopeFor(name: string): Promise<Scope>;
  /** A scope judging as `did` on alice's port — read-only (CAN). For DIDs
   *  that are not lane parties (no signer exists for them). */
  judgeScope(did: string): Scope;
  /** A raw link add signed by the port's agent ({data:{...}} shape). */
  addLink(l: { data: { source: string; predicate: string; target: string } }): Promise<unknown>;
  /** A link authored by a named party. `opts.valid:false` is a forged
   *  signature — impossible on a real executor (throws LaneSkip there). */
  injectLink(source: string, predicate: string, authorName: string, target: string, opts?: { valid?: boolean }): Promise<unknown>;
  /** The party's own port on this shared perspective. */
  perspectiveFor(name: string): Promise<Ad4mPerspectivePort>;
  /** Waits until `cond` holds — live pushes are asynchronous on a real
   *  executor; on the fake the condition is already true after a commit. */
  waitFor(cond: () => boolean, label?: string, timeoutMs?: number): Promise<void>;
  /** The fake's internals — set only on the default lane. */
  fake?: SharedFake;
}

/** A condition a real executor cannot express; the test skips itself. */
export class LaneSkip extends Error {}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function waitUntil(cond: () => boolean, label: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(50);
  }
}

// ---------------------------------------------------------------------------
// default lane — the in-memory fake
// ---------------------------------------------------------------------------

function fakeShared(): LaneShared {
  const shared = createSharedFake();
  const port = new FakePerspective({ agent: 'did:test:alice', shared });
  const did = (name: string) => `did:test:${name}`;
  return {
    port,
    fake: shared,
    did,
    async scopeFor(name: string): Promise<Scope> {
      const perspective = new FakePerspective({ agent: did(name), shared });
      return createAd4mScope({ perspective, agent: did(name) });
    },
    judgeScope(didString: string): Scope {
      return createAd4mScope({ perspective: port, agent: didString });
    },
    async addLink(l) { return port.addLink(l); },
    async injectLink(source, predicate, authorName, target, opts) {
      return fakeInjectLink(shared, source, predicate, did(authorName), target, opts);
    },
    async perspectiveFor(name) {
      return new FakePerspective({ agent: did(name), shared });
    },
    async waitFor(cond, label = 'condition', timeoutMs = 2000) {
      return waitUntil(cond, label, timeoutMs);
    },
  };
}

// ---------------------------------------------------------------------------
// real lane — a live executor + hosted tenants
// ---------------------------------------------------------------------------

interface RealWorld {
  url: string;
  client: AnyClient;          // operator session — alice
  aliceDid: string;
  storeUrl: string;
  storeKey: string;
  tenants: Map<string, { did: string; client: AnyClient }>;
  minting: Map<string, Promise<{ did: string; client: AnyClient }>>;
  signupsOpened: boolean;
  Ad4mClient: new (url: string, token?: string) => AnyClient;
  Perspective: new (links?: unknown[]) => unknown;
}

let world: RealWorld | null = null;

function worldConfig(): { hostPort: number; storeUrl: string; storeKey: string; adminCredential: string } {
  return JSON.parse(readFileSync(env('AD4M_WORLD'), 'utf8'));
}

async function connect(): Promise<RealWorld> {
  const clientPath = process.env.AD4M_CLIENT ?? path.join(executorRoot(), 'core/lib/index.js');
  const sdk = await import(clientPath);
  const Ad4mClient = sdk.Ad4mClient as new (url: string, token?: string) => AnyClient;
  const cfg = worldConfig();
  const url = process.env.AD4M_URL ?? `http://127.0.0.1:${cfg.hostPort}`;
  const token = process.env.AD4M_TOKEN ?? cfg.adminCredential;
  const client = new Ad4mClient(url, token);
  const st = await client.agent.status();
  if (!st.isInitialized) await client.agent.generate(PASSPHRASE);
  else if (!st.isUnlocked) await client.agent.unlock(PASSPHRASE);
  const aliceDid = (await client.agent.me()).did;
  const w: RealWorld = {
    url, client, aliceDid,
    storeUrl: cfg.storeUrl, storeKey: cfg.storeKey,
    tenants: new Map(), minting: new Map(), signupsOpened: false,
    Ad4mClient, Perspective: sdk.Perspective,
  };
  world = w;
  return w;
}

/** The host answers `agent.generate`-level calls: the lane fails fast when
 *  the executor is not there. */
async function ensureWorld(): Promise<RealWorld> {
  if (world !== null) return world;
  return connect();
}

/** JSON-lines test holder (target/release/examples/holder), as
 *  tests/js/helpers/identity.ts drives it. */
class Holder {
  private child: ChildProcess;
  private answers: string[] = [];
  private waiting: ((line: string) => void)[] = [];
  constructor() {
    this.child = spawn(path.join(executorRoot(), 'target/release/examples/holder'), [], {
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const lines = createInterface({ input: this.child.stdout! });
    lines.on('line', (line) => {
      const next = this.waiting.shift();
      if (next) next(line); else this.answers.push(line);
    });
  }
  async send(command: Record<string, unknown>): Promise<any> {
    this.child.stdin!.write(JSON.stringify(command) + '\n');
    const line = this.answers.length
      ? this.answers.shift()!
      : await new Promise<string>((resolve) => this.waiting.push(resolve));
    const answer = JSON.parse(line);
    if (answer?.error) throw new Error(answer.error);
    return answer;
  }
  async stop() { this.child.stdin!.end(); this.child.kill('SIGKILL'); }
}

/** An OS-assigned free loopback port — vitest runs the test files in
 *  parallel workers, so a fixed per-file counter collides across files. */
async function freePort(): Promise<number> {
  const srv = createServer();
  await new Promise<void>((res) => srv.listen(0, '127.0.0.1', res));
  const port = (srv.address() as { port: number }).port;
  await new Promise((res) => srv.close(res));
  return port;
}

/** Starts a person's executor on a fresh data dir (init --universe local).
 *  Returns its process; the caller kills it by pid. */
async function startPersonExecutor(w: RealWorld, label: string): Promise<{ process: ChildProcess; port: number; dataPath: string }> {
  const port = await freePort();
  const dataPath = mkdtempSync(path.join(tmpdir(), `ad4m-spec-${label}-`));
  const bin = path.join(executorRoot(), 'target/release/ad4m-executor');
  execFileSync(bin, ['init', '--data-path', dataPath, '--universe', 'local']);
  const logPath = `${dataPath}/run.log`;
  const out = openSync(logPath, 'w');
  const child = spawn(bin, [
    'run', '--app-data-path', dataPath, '--port', String(port),
    '--language-language-only', 'false', '--run-dapp-server', 'false',
    '--run-holochain', 'false', '--insecure-no-admin-credential',
  ], {
    stdio: ['ignore', out, out],
    env: {
      ...process.env,
      AD4M_UNIVERSE: 'local',
      AD4M_IDENTITY_STORE_URL: w.storeUrl,
      AD4M_IDENTITY_STORE_KEYS: w.storeKey,
      AD4M_JOINS_PER_HOUR: '100000',
    },
  });
  const deadline = Date.now() + 60_000;
  for (;;) {
    const log = readFileSync(logPath, 'utf8');
    if (log.includes(`API server starting on http://127.0.0.1:${port}/api/v1`)) break;
    if (child.exitCode !== null) throw new Error(`${label} executor exited ${child.exitCode}: ${log.slice(-800)}`);
    if (Date.now() > deadline) throw new Error(`${label} executor did not come up in 60 s (log ${logPath})`);
    await sleep(100);
  }
  return { process: child, port, dataPath };
}

/** The tenant recipe of tests/js/helpers/tenants.ts: a person's executor,
 *  an identity on it, `host.join`, then a key login — a real DID with real
 *  signatures on the host executor. */
async function mint(w: RealWorld, label: string): Promise<{ did: string; client: AnyClient }> {
  const cached = w.tenants.get(label);
  if (cached !== undefined) return cached;
  if (w.minting.has(label)) return w.minting.get(label)!;
  const pending = doMint(w, label);
  w.minting.set(label, pending);
  try { return await pending; } finally { w.minting.delete(label); }
}

async function doMint(w: RealWorld, label: string): Promise<{ did: string; client: AnyClient }> {
  if (!w.signupsOpened) {
    await w.client.runtime.setMultiUserEnabled(true);
    await w.client.host.setPolicy({ signup: 'anyone' });
    w.signupsOpened = true;
  }
  const { process: personProcess, port, dataPath } = await startPersonExecutor(w, label);
  const person = new w.Ad4mClient(`http://127.0.0.1:${port}`);
  const holder = new Holder();
  try {
    await person.agent.generate(PASSPHRASE);
    await holder.send({ cmd: 'connect', url: `http://127.0.0.1:${port}`, token: '' });
    const didScid: string = (await holder.send({ cmd: 'create' })).did;
    const opened = await holder.send({ cmd: 'open', did: didScid, store: w.storeUrl });
    const anonymous = new w.Ad4mClient(w.url);
    const joined = await anonymous.host.join(didScid, opened.offerString);
    await holder.send({ cmd: 'waitClaim' });
    await holder.send({ cmd: 'confirm', name: label, kind: 'server', keepMaster: false });
    const deadline = Date.now() + 60_000;
    for (;;) {
      const s = await w.client.host.joinStatus(joined.joinHandle);
      if (s.state === 'active') break;
      if (Date.now() > deadline) throw new Error(`tenant ${label} never became active: ${JSON.stringify(s)}`);
      await sleep(200);
    }
    const challenge = await w.client.agent.sessionChallenge();
    const proof = await person.agent.signSessionStatement({
      v: 1, purpose: 'login', executor: challenge.executor,
      audience: w.url, challenge: challenge.challenge,
      client: { kind: 'native' }, issuedAt: Math.floor(Date.now() / 1000),
    });
    const token = (await w.client.agent.loginWithKey(proof, APP)).token;
    const client = new w.Ad4mClient(w.url, token);
    const did = (await client.agent.status()).did!;
    const tenant = { did, client };
    w.tenants.set(label, tenant);
    return tenant;
  } finally {
    await holder.stop();
    const gone = new Promise(r => personProcess.once('exit', r));
    if (personProcess.kill('SIGKILL')) await gone;
    rmSync(dataPath, { recursive: true, force: true });
  }
}

function realShared(w: RealWorld, port: Ad4mPerspectivePort & { add?: unknown }): LaneShared {
  /** Lazily published neighbourhood URL — publishing costs ~a second, so
   *  only tests that bring in another agent pay it. */
  let publish: Promise<string> | null = null;
  const joined = new Map<string, Promise<Ad4mPerspectivePort>>();
  const did = (name: string): string => {
    if (name === 'alice') return w.aliceDid;
    const t = w.tenants.get(name);
    if (t === undefined) {
      throw new LaneSkip(`no real DID for '${name}' — pass it to setup({parties:['${name}']}) or use injectLink`);
    }
    return t.did;
  };
  const publishUrl = (): Promise<string> => {
    publish ??= (async () => {
      const templated = await w.client.languages.applyTemplateAndPublish(
        LOCAL_LINK_LANGUAGE, JSON.stringify({ uid: randomUUID(), name: 'spec-test' }));
      return w.client.neighbourhood.publishFromPerspective(
        port.uuid, templated.address, new w.Perspective([]));
    })();
    return publish;
  };
  return {
    port,
    did,
    async scopeFor(name: string): Promise<Scope> {
      const perspective = await this.perspectiveFor(name);
      return createAd4mScope({ perspective, agent: did(name) });
    },
    judgeScope(didString: string): Scope {
      return createAd4mScope({ perspective: port, agent: didString });
    },
    async addLink(l) { return (port as any).add(l.data); },
    async injectLink(source, predicate, authorName, target, opts) {
      if (opts?.valid === false) {
        throw new LaneSkip('a real executor signs every link; an invalid proof cannot be injected');
      }
      const p = await this.perspectiveFor(authorName);
      return (p as any).add({ source, predicate, target });
    },
    async perspectiveFor(name: string): Promise<Ad4mPerspectivePort> {
      if (name === 'alice') return port;
      let pending = joined.get(name);
      if (pending === undefined) {
        pending = (async () => {
          const tenant = await mint(w, name);
          const handle = await tenant.client.neighbourhood.joinFromUrl(await publishUrl());
          return tenant.client.perspective.byUUID(handle.uuid);
        })();
        joined.set(name, pending);
      }
      return pending;
    },
    async waitFor(cond, label = 'condition', timeoutMs = 20_000) {
      return waitUntil(cond, label, timeoutMs);
    },
  };
}

/** A fresh perspective per test, alice's scope on it. `parties` are
 *  minted up front when real (a mint costs seconds) so their DIDs can be
 *  read synchronously inside the test. */
export async function setup(opts?: { parties?: string[] }): Promise<{
  shared: LaneShared; port: Ad4mPerspectivePort; scope: Scope;
}> {
  if (!REAL) {
    const shared = fakeShared();
    return { shared, port: shared.port, scope: createAd4mScope({ perspective: shared.port, agent: 'did:test:alice' }) };
  }
  const w = await ensureWorld();
  for (const name of opts?.parties ?? []) await mint(w, name);
  const handle = await w.client.perspective.add(`spec-test-${randomUUID().slice(0, 8)}`);
  const proxy = await w.client.perspective.byUUID(handle.uuid);
  const shared = realShared(w, proxy as unknown as Ad4mPerspectivePort & { add?: unknown });
  return { shared, port: shared.port, scope: createAd4mScope({ perspective: shared.port, agent: w.aliceDid }) };
}

/**
 * `obj` with some members overridden — for injecting failures around the
 * SDK objects. A `Object.create` wrapper breaks a real proxy: the SDK's
 * classes use `#private` fields, so a method looked up through the
 * wrapper's prototype runs with `this` = the wrapper and throws a
 * TypeError that the adapter maps to a misleading `invalid` refusal.
 * The proxy binds every method to the real target instead.
 */
export function wrapObj<T extends object>(obj: T, overrides: { [K in keyof T]?: T[K] }): T {
  return new Proxy(obj, {
    get(target, key) {
      if (key in overrides) return overrides[key as keyof T];
      const v = Reflect.get(target, key);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}

/**
 * `port` with its `client.subscribe` wrapped — the way a test injects or
 * fails around subscription registration. `patch(orig, uuid, query, opts)`
 * decides per call; return `orig(...)` for the normal path. Works on the
 * fake (client === the perspective itself) and on the SDK proxy alike.
 */
export function wrapSubscribe(
  port: Ad4mPerspectivePort,
  patch: (
    orig: Ad4mPerspectiveClientPort['subscribe'],
    uuid: string,
    query: { sparql: string } | { className: string | string[]; queryJson: string },
    opts?: unknown,
  ) => Promise<Subscribed>,
): Ad4mPerspectivePort {
  const client = wrapObj(port.client, {
    subscribe: (
      uuid: string,
      query: { sparql: string } | { className: string | string[]; queryJson: string },
      opts?: unknown,
    ) => patch(port.client.subscribe.bind(port.client), uuid, query, opts),
  } as Partial<Ad4mPerspectiveClientPort>);
  return wrapObj(port, { client });
}
