/**
 * server-sync-harness.ts — the machinery for the opt-in server-sync
 * suite: did:key test agents, the executor's `ad4m:host` bindings over
 * node:crypto, a per-instance loader for the real server-link-language
 * bundle, and a spawned link-server process.
 *
 * The language itself is loaded unchanged: its `ad4m:host` import, its
 * two template variables (SERVER_URL, UID) and the one `new WebSocket`
 * call are rewritten in the loaded source text only — the file on disk
 * is never touched.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import {
  createDecipheriv, createHash, createPrivateKey, createPublicKey,
  diffieHellman, generateKeyPairSync, hkdfSync, sign as edSign,
  type KeyObject,
} from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  LinkLanguageModule, LinkLanguagePort,
  PerspectiveDiff, PerspectiveExpression,
} from '../src/link-language.js';
import { portFromModule } from '../src/link-language.js';

// ---- did:key test agents (node:crypto only) ----

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58Encode(bytes: Uint8Array): string {
  const digits: number[] = [];
  for (const byte of bytes) {
    let carry = byte;
    for (let i = 0; i < digits.length; i++) {
      const x = digits[i]! * 256 + carry;
      digits[i] = x % 58;
      carry = (x / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let out = '';
  for (const b of bytes) {
    if (b !== 0) break;
    out += '1';
  }
  for (let i = digits.length - 1; i >= 0; i--) out += B58[digits[i]!];
  return out;
}

export interface TestAgent {
  did: string;
  /** Raw 32-byte ed25519 public key. */
  pubRaw: Uint8Array;
  /** The 32-byte ed25519 seed (the "secret" the executor holds). */
  seed: Uint8Array;
  privateKey: KeyObject;
}

export function makeAgent(): TestAgent {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pubDer = publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
  const privDer = privateKey.export({ format: 'der', type: 'pkcs8' }) as Buffer;
  const pubRaw = Uint8Array.from(pubDer.subarray(-32));
  const seed = Uint8Array.from(privDer.subarray(-32));
  const prefixed = new Uint8Array(34);
  prefixed.set([0xed, 0x01]);
  prefixed.set(pubRaw, 2);
  return { did: `did:key:z${base58Encode(prefixed)}`, pubRaw, seed, privateKey };
}

/** `agentSignStringHex` signs SHA-256(message), not the raw message —
 *  the convention link-server verifies (link-server/src/auth.ts). */
export function agentSignStringHex(agent: TestAgent, payload: string): string {
  const digest = createHash('sha256').update(payload, 'utf8').digest();
  return edSign(null, digest, agent.privateKey).toString('hex');
}

// ---- the executor's sealed box: agentOpenSealed over node:crypto ----

const FIELD_P = (1n << 255n) - 19n;

function fieldInv(x: bigint): bigint {
  let r = 1n;
  let b = ((x % FIELD_P) + FIELD_P) % FIELD_P;
  let e = FIELD_P - 2n;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % FIELD_P;
    b = (b * b) % FIELD_P;
    e >>= 1n;
  }
  return r;
}

/** RFC 7748: the Montgomery u-coordinate of a compressed Ed25519 point. */
function edPubToMontgomery(edPub: Uint8Array): Uint8Array {
  const bytes = Uint8Array.from(edPub);
  bytes[31] &= 0x7f; // the high bit is the x sign, not part of y
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(bytes[i]!);
  const u = ((1n + y) * fieldInv(1n - y + FIELD_P)) % FIELD_P;
  const out = new Uint8Array(32);
  let v = u;
  for (let i = 0; i < 32; i++) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

/** RFC 8032: an ed25519 seed's X25519 secret (SHA-512 half, clamped). */
function edSecretToMontgomery(seed: Uint8Array): Uint8Array {
  const h = createHash('sha512').update(seed).digest();
  const s = Uint8Array.from(h.subarray(0, 32));
  s[0]! &= 248;
  s[31]! &= 127;
  s[31]! |= 64;
  return s;
}

// RFC 8410 wrappers: raw 32-byte Curve25519 keys as PKCS8 / SPKI DER.
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');

export interface SealedBox {
  ephemeralPublicKey: string;
  nonce: string;
  ciphertext: string;
}

/** The executor's `agentOpenSealed`: open a box sealed to this agent's
 *  did:key (ephemeral-X25519 ECDH -> HKDF-SHA256 -> AES-256-GCM).
 *  Returns the plaintext as hex, the form `openRoomKey` reads. */
export function agentOpenSealed(agent: TestAgent, box: SealedBox): string {
  const secret = edSecretToMontgomery(agent.seed);
  const recipientPub = edPubToMontgomery(agent.pubRaw);
  const ephemeralPub = Buffer.from(box.ephemeralPublicKey, 'hex');
  const shared = diffieHellman({
    privateKey: createPrivateKey({
      key: Buffer.concat([X25519_PKCS8_PREFIX, Buffer.from(secret)]),
      format: 'der', type: 'pkcs8',
    }),
    publicKey: createPublicKey({
      key: Buffer.concat([X25519_SPKI_PREFIX, ephemeralPub]),
      format: 'der', type: 'spki',
    }),
  });
  const salt = Buffer.concat([ephemeralPub, Buffer.from(recipientPub)]);
  const key = hkdfSync('sha256', shared, salt, 'ad4m:sealed-box:v1', 32);
  const ct = Buffer.from(box.ciphertext, 'hex');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key), Buffer.from(box.nonce, 'hex'));
  decipher.setAuthTag(ct.subarray(ct.length - 16));
  return Buffer.concat([decipher.update(ct.subarray(0, ct.length - 16)), decipher.final()]).toString('hex');
}

// ---- the spawned link-server ----

export interface LinkServerHandle {
  url: string;
  port: number;
  dataDir: string;
  proc: ChildProcess;
  stop(): Promise<void>;
}

/** Boots the real link-server on 127.0.0.1, a random free port, a fresh
 *  data dir, auto-admit on. Runs a generated `buildServer` wrapper (the
 *  shape link-server's own startTestServer uses) so the suite can lift
 *  the per-IP / per-JWT rate limits: ~20 replicas polling a shared
 *  loopback server otherwise trip 429s with ~40 s backoffs. */
export async function startLinkServer(dir: string): Promise<LinkServerHandle> {
  const dataDir = mkdtempSync(join(tmpdir(), 'link-server-data-'));
  const wrapper = join(dataDir, 'serve.mts');
  writeFileSync(wrapper, `
import { buildServer } from ${JSON.stringify(`file://${dir}/src/server.ts`)};
const { app } = await buildServer({
  dataDir: ${JSON.stringify(dataDir)},
  autoAdmit: true,
  logger: true,
  telepresenceGraceMs: 300,
  rateLimits: {
    authIp: { limit: 100_000, windowMs: 60_000 },
    roomJwt: { limit: 100_000, windowMs: 60_000 },
    commitBytes: { limit: 1 << 30, windowMs: 60_000 },
    missingJwt: { limit: 1_000_000, windowMs: 60_000 },
  },
  wsOptions: { wsMessageLimit: 100_000 },
});
await app.listen({ port: 0, host: '127.0.0.1' });
`);
  const proc = spawn(process.execPath, [
    '--import', 'tsx', wrapper,
  ], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  proc.stdout!.on('data', d => { log += d; });
  proc.stderr!.on('data', d => { log += d; });
  const url = await waitFor(() => {
    const m = log.match(/Server listening at (https?:\/\/[\w.:-]+)/);
    return m?.[1];
  }, 15_000).catch(() => {
    proc.kill('SIGKILL');
    throw new Error(`link-server did not report a port. Output:\n${log}`);
  });
  const port = Number(url.split(':').pop());
  return {
    url, port, dataDir, proc,
    stop: async () => {
      proc.kill('SIGKILL');
      await new Promise<void>(resolve => {
        if (proc.exitCode !== null || proc.killed) return resolve();
        proc.once('exit', () => resolve());
        setTimeout(resolve, 5_000);
      });
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

// ---- the per-instance host bindings + bundle loader ----

/** A socket that never opens: the partition a test holds over one
 *  replica. `close()` fires the close event the reconnect loop waits on. */
export class SilentSocket {
  private readonly listeners = new Map<string, Set<(event?: unknown) => void>>();
  addEventListener(type: string, cb: (event?: unknown) => void): void {
    let set = this.listeners.get(type);
    if (set === undefined) this.listeners.set(type, set = new Set());
    set.add(cb);
  }
  removeEventListener(type: string, cb: (event?: unknown) => void): void {
    this.listeners.get(type)?.delete(cb);
  }
  send(): void { /* partitioned — drops */ }
  close(): void {
    for (const cb of this.listeners.get('close') ?? []) cb({ code: 4005, reason: 'test partition' });
  }
}

/** One replica's host side: the bindings the bundle imports plus the
 *  knobs the tests drive (diff gating, WS partition, recorded state). */
export interface ReplicaHost {
  agent: TestAgent;
  storage: Map<string, string>;
  /** every emitSyncStateChange call, in order */
  syncStates: string[];
  /** diffs the language pushed through emitPerspectiveDiff (delivered) */
  emittedDiffs: PerspectiveDiff[];
  /** signals the language pushed through emitTelepresenceSignal */
  telepresence: Array<{ payload: PerspectiveExpression; recipientDid?: string }>;
  /** live real sockets the language opened */
  sockets: WebSocket[];
  /** sockets created while partitioned — held open-less until closed */
  silents: SilentSocket[];
  /** while true, `new WebSocket` in the bundle returns a SilentSocket */
  partition: boolean;
  /** while true, inbound diffs queue on `gatedDiffs` instead of the port */
  gateDiffs: boolean;
  gatedDiffs: PerspectiveDiff[];
  emitPerspectiveDiff?: (diff: PerspectiveDiff) => void;
  emitTelepresenceSignal?: (payload: PerspectiveExpression, recipientDid?: string) => void;
}

export function makeHost(agent: TestAgent): ReplicaHost {
  return {
    agent,
    storage: new Map(),
    syncStates: [],
    emittedDiffs: [],
    telepresence: [],
    sockets: [],
    silents: [],
    partition: false,
    gateDiffs: false,
    gatedDiffs: [],
  };
}

const HOST_GLOBAL = '__ad4mSllHosts';

type HostRegistry = Record<string, Record<string, unknown>>;
function registry(): HostRegistry {
  const g = globalThis as unknown as Record<string, HostRegistry | undefined>;
  return g[HOST_GLOBAL] ??= {};
}

export interface Replica {
  mod: LinkLanguageModule;
  host: ReplicaHost;
  port: LinkLanguagePort;
}

/**
 * Loads one replica of the language: the bundle text patched for this
 * instance and imported as a fresh module (the `#id` fragment gives it
 * its own module-level state). Returns the port and the host side the
 * emitted events land on.
 */
export async function loadReplica(
  bundleText: string,
  opts: { id: string; agent: TestAgent; serverUrl: string; roomId: string },
): Promise<Replica> {
  const { id, agent, serverUrl, roomId } = opts;
  const host = makeHost(agent);

  function wsImpl(this: unknown, url: string): SilentSocket | WebSocket {
    if (host.partition) {
      const s = new SilentSocket();
      host.silents.push(s);
      return s;
    }
    const ws = new WebSocket(url);
    host.sockets.push(ws);
    return ws;
  }

  const stub = (name: string) => () => {
    throw new Error(`ad4m:host.${name} is not implemented by the test host`);
  };
  registry()[id] = {
    agentDid: () => agent.did,
    agentSigningKeyId: () => `${agent.did}#key-1`,
    agentSign: stub('agentSign'),
    agentSignStringHex: (p: string) => agentSignStringHex(agent, p),
    agentOpenSealed: (box: SealedBox) => agentOpenSealed(agent, box),
    agentCreateSignedExpression: stub('agentCreateSignedExpression'),
    agentGetAllLocalUserDids: () => [agent.did],
    agentCreateSignedExpressionForUser: stub('agentCreateSignedExpressionForUser'),
    agentDidForUser: stub('agentDidForUser'),
    holochainRegisterDnas: stub('holochainRegisterDnas'),
    holochainCall: stub('holochainCall'),
    holochainCallAsync: stub('holochainCallAsync'),
    httpFetch: async (url: string, method: string, headers: string, body?: string) => {
      const res = await fetch(url, {
        method,
        headers: JSON.parse(headers) as Record<string, string>,
        ...(body !== undefined && body !== '' ? { body } : {}),
      });
      return { status: res.status, body: await res.text() };
    },
    hash: stub('hash'),
    languageStorageDirectory: () => '/tmp/server-link-language-test',
    languageAddress: () => 'lang://server-link-language',
    languageSettings: () => ({}),
    emitPerspectiveDiff: (diff: PerspectiveDiff) => {
      if (host.gateDiffs) {
        host.gatedDiffs.push(diff);
        return;
      }
      host.emittedDiffs.push(diff);
      host.emitPerspectiveDiff?.(diff);
    },
    emitSyncStateChange: (state: string) => { host.syncStates.push(state); },
    emitTelepresenceSignal: (payload: PerspectiveExpression, recipientDid?: string) => {
      host.telepresence.push({ payload, ...(recipientDid !== undefined ? { recipientDid } : {}) });
      host.emitTelepresenceSignal?.(payload, recipientDid);
    },
    emitSignal: stub('emitSignal'),
    storageGet: (key: string) => host.storage.get(key),
    storagePut: (key: string, value: string) => void host.storage.set(key, value),
    storageDelete: (key: string) => void host.storage.delete(key),
    storageListKeys: (prefix?: string) =>
      [...host.storage.keys()].filter(k => prefix === undefined || prefix === '' || k.startsWith(prefix)),
    readStorageFile: stub('readStorageFile'),
    writeStorageFile: stub('writeStorageFile'),
    wsImpl,
  };

  let patched = bundleText.replace(
    /import\s*\{([^}]*)\}\s*from\s*"ad4m:host";/,
    (_m, names: string) =>
      `const {${names}} = globalThis.${HOST_GLOBAL}[${JSON.stringify(id)}];\n` +
      `const WebSocket = globalThis.${HOST_GLOBAL}[${JSON.stringify(id)}].wsImpl;`,
  );
  if (patched === bundleText) throw new Error('bundle has no `ad4m:host` import');
  for (const [name, value] of [
    ['SERVER_URL', serverUrl],
    ['UID', roomId],
  ] as const) {
    const before = patched;
    patched = patched.replace(
      new RegExp(`var ${name} = "[^"]*";`),
      `var ${name} = ${JSON.stringify(value)};`,
    );
    if (patched === before) throw new Error(`bundle: template variable ${name} not found`);
  }

  const mod = await import(
    `data:text/javascript;charset=utf-8,${encodeURIComponent(patched)}#${id}`
  ) as LinkLanguageModule;
  const parts = portFromModule(mod) as ReturnType<typeof portFromModule> & {
    emitTelepresenceSignal?: (payload: PerspectiveExpression, recipientDid?: string) => void;
  };
  host.emitPerspectiveDiff = parts.emitPerspectiveDiff;
  host.emitTelepresenceSignal = parts.emitTelepresenceSignal;
  return { mod, host, port: parts.port };
}

/** Closes the live sockets and partitions the replica: every later
 *  socket the language opens is a SilentSocket that never connects.
 *  Waits until the language's reconnect attempt has landed on one, so
 *  "partitioned" is provably true when this returns. */
export async function partitionReplica(host: ReplicaHost): Promise<void> {
  host.partition = true;
  for (const ws of host.sockets.splice(0)) ws.close(4000, 'test partition');
  await waitFor(() => host.silents.length > 0, 15_000);
}

/** Un-partitions: the silent socket closes, the reconnect loop opens a
 *  real socket, onOpen re-runs the catch-up pull. */
export function releaseReplica(host: ReplicaHost): void {
  host.partition = false;
  for (const s of host.silents.splice(0)) s.close();
}

// ---- polling ----

export async function waitFor<T>(
  fn: () => T | Promise<T | undefined> | undefined,
  timeoutMs = 30_000,
  intervalMs = 75,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v !== undefined && v !== false && v !== null) return v;
    if (Date.now() > deadline) throw new Error(`waitFor timed out after ${timeoutMs}ms`);
    await new Promise(r => setTimeout(r, intervalMs));
  }
}
