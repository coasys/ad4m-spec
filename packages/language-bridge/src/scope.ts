/**
 * scope.ts — `createLinkLanguageScope`: a spec `Scope` whose shared
 * storage is an AD4M link language, unchanged.
 *
 *   EMIT   -> plan a diff over a shadow of the pool, `commit` it, then
 *             apply it locally (the executor pattern: commit does not
 *             echo the diff back)
 *   ASK    -> semtrex over the pool's instance trees (the shared
 *             askRecords pipeline — not a second query engine)
 *   LIVE   -> re-answer when the pool changes — own commits or diffs
 *             pushed through the port's onDiff / pulled by `sync()`
 *   SIGNAL -> the port's telepresence (send-signal / send-broadcast);
 *             refused not-supported when the port has none
 *   RESOLVE/flows/home verbs -> refused (the port cannot express them)
 *
 * Provenance is kept as delivered: author, timestamp, proof ride the
 * link into the statement tree, untouched. The bridge never signs what
 * the language did not: without a `sign` hook outgoing links carry an
 * empty proof (unsigned), and without a `verify` hook nothing ever
 * reports `verified` — level `signed` means "a PROOF is attached,
 * nobody checked it here" (spec 8.7).
 *
 * The limit the carrier cannot express is stated, not hidden: a diff
 * removal re-sends the ORIGINAL signed link — nothing signs the
 * removal, so "who retracted this" is unknowable (pool.dropped /
 * REPORT.md carry this kind of diagnosis).
 */

import {
  type Tree, type Provenance, type Scope,
  t, child, get, cloneTree, answerHash,
  S, refusal, receipt,
} from '@ad4m-spec/core';
import {
  createBindingTable, installShapeSymbols, ensureSymbol,
  askRecords, type MatchCtx, type SemTable,
} from '@ad4m-spec/ceptr-binding';
import {
  SYMBOLS, effectiveProvenance, findChild, provenanceField, provenanceLevel,
} from 'ceptr-js';
import type {
  LinkExpression, PerspectiveDiff, PerspectiveExpression, LinkLanguagePort,
} from './link-language.js';
import { LinkPool, type PoolRecord } from './pool.js';
import { planEmit, type SignFn } from './plan.js';
import { decodeLiteral } from '@ad4m-spec/adapter-ad4m';

export interface LinkLanguageScopeOptions {
  /** Agent id this scope view belongs to (ctx.self, EMIT author). */
  agent: string;
  /** The link language (the port — see link-language.ts). */
  port: LinkLanguagePort;
  /** The scope's own address — SCOPE children are checked against it. */
  address?: string;
  /** Injectable clock -> ISO 8601 time (tests drive it). */
  clock?: () => string;
  /** `by:@ROLE` role lookup (flows aside, same hole as memory-scope). */
  hasRole?: (author: string, role: string) => boolean;
  /** Sign outgoing links — the ambient-agent signer the executor would
   *  provide. Absent = the bridge writes unsigned links (`proof: {}`). */
  sign?: SignFn;
  /** Verify an inbound link's proof. Absent = nothing ever reports
   *  `verified` (spec: that level only comes from a caller's check). */
  verify?: (link: LinkExpression) => boolean;
  /** IRI namespace for fresh predicates (adapter default `spec://`). */
  namespace?: string;
  /** Mints an instance address (default: random, under the namespace). */
  mint?: () => string;
  /** Shared replica state — `as()` views and tests pass one in. */
  replica?: LinkReplica;
}

interface LiveAsk {
  handle: string;
  pattern: string;
  envelope?: Tree;
  agent: string;
  lastHash: string;
}

/** The mutable state one replica's scope views share. */
export interface LinkReplica {
  port: LinkLanguagePort;
  pool: LinkPool;
  sem: SemTable;
  live: Map<string, LiveAsk>;
  listeners: Map<string, Set<(answer: Tree) => void>>;
  /** agent -> tag -> listeners (`signal:<tag>` handles). */
  signalSubs: Map<string, Map<string, Set<(answer: Tree) => void>>>;
  /** Agents this replica's views act as — told to the language via
   *  `peersSetLocal` (the `set-local` call of the port). */
  localAgents: Set<string>;
  remotePeers: string[];
  lastRevision: string | null;
  /** Why the stored links could not be read yet; every signal is refused until they are. */
  pullError?: string;
  handleCounter: number;
  queue: Promise<unknown>;
  closed: boolean;
}

export function createLinkLanguageScope(opts: LinkLanguageScopeOptions): LinkLanguageScope {
  return new LinkLanguageScope(opts);
}

export class LinkLanguageScope implements Scope {
  protected readonly agent: string;
  protected readonly address: string;
  protected readonly clock: () => string;
  protected readonly hasRole?: (author: string, role: string) => boolean;
  protected readonly sign?: SignFn;
  protected readonly verify?: (link: LinkExpression) => boolean;
  protected readonly mint: () => string;
  protected readonly replica: LinkReplica;

  constructor(opts: LinkLanguageScopeOptions) {
    this.agent = opts.agent;
    this.address = opts.address ?? 'link://scope';
    this.clock = opts.clock ?? monotonicClock();
    this.hasRole = opts.hasRole;
    this.sign = opts.sign;
    this.verify = opts.verify;
    this.mint = opts.mint ?? (() => `${opts.namespace ?? 'spec://'}obj/${globalThis.crypto.randomUUID()}`);
    if (opts.replica !== undefined) {
      this.replica = opts.replica;
    } else {
      const sem = createBindingTable();
      // synthetic-record symbols: peers and the revision ride ASK as
      // instances (spec 6.8), so patterns can name them
      for (const s of ['PEER', 'REVISION', 'AGENT', 'ONLINE']) ensureSymbol(sem, s);
      this.replica = {
        port: opts.port,
        pool: new LinkPool(def => installShapeSymbols(sem, def), opts.namespace),
        sem,
        live: new Map(),
        listeners: new Map(),
        signalSubs: new Map(),
        localAgents: new Set(),
        remotePeers: [],
        lastRevision: null,
        handleCounter: 0,
        queue: Promise.resolve(),
        closed: false,
      };
      // the initial pull precedes the first send's dispatch
      this.replica.queue = this.pullInitial();
      this.replica.port.onDiff?.(diff => this.inboundDiff(diff));
      this.replica.port.onTelepresenceSignal?.((expr, recipientDid) => this.inboundSignal(expr, recipientDid));
    }
    this.replica.localAgents.add(this.agent);
    this.replica.port.peersSetLocal?.([...this.replica.localAgents]);
  }

  /** Another agent's view on the same replica — the `set-local` set
   *  grows (how the spec's multi-agent group rides one link language). */
  as(agentId: string): Scope {
    const scope = new LinkLanguageScope({
      agent: agentId, port: this.replica.port, address: this.address,
      clock: this.clock, mint: this.mint,
      ...(this.hasRole !== undefined ? { hasRole: this.hasRole } : {}),
      ...(this.sign !== undefined ? { sign: this.sign } : {}),
      ...(this.verify !== undefined ? { verify: this.verify } : {}),
      replica: this.replica,
    });
    return scope;
  }

  /** The diagnostics a link-only store owes a reader — reported, not
   *  hidden (dropped sources, disagreeing shape defs). */
  get diagnostics(): { dropped: LinkPool['dropped']; conflicts: LinkPool['conflicts'] } {
    return { dropped: this.replica.pool.dropped, conflicts: this.replica.pool.conflicts };
  }

  private async pullInitial(): Promise<void> {
    const port = this.replica.port;
    try {
      if (port.render !== undefined) {
        const rendered = await port.render();
        if (rendered?.links !== undefined && rendered.links.length > 0) {
          this.inboundDiff({ additions: rendered.links, removals: [] });
        }
      }
      if (port.sync !== undefined) {
        const diff = await port.sync();
        if (diff !== null && diff !== undefined) this.inboundDiff(diff);
      }
      delete this.replica.pullError;
    } catch (e) {
      this.replica.pullError = errorMessage(e);
      return;
    }
    await this.refreshMeta();
  }

  private async refreshMeta(): Promise<void> {
    const port = this.replica.port;
    try {
      if (port.peersRemote !== undefined) {
        this.replica.remotePeers = (await port.peersRemote()) as string[];
      }
      if (port.currentRevision !== undefined) {
        this.replica.lastRevision = await port.currentRevision();
      }
    } catch { /* best-effort */ }
  }

  /** A diff the language pushed (or `sync`/`render` returned). */
  private inboundDiff(diff: PerspectiveDiff): void {
    const touched = this.replica.pool.applyDiff(diff);
    if (touched.size > 0) {
      this.reanswer();
      void this.refreshMeta();
    }
  }

  /** The serialized send queue: EMIT planning reads a stable pool while
   *  a commit is in flight. */
  async send(signal: Tree): Promise<Tree> {
    const r = this.replica;
    const next = r.queue.then(() => this.dispatch(signal));
    r.queue = next.catch(() => undefined);
    return next;
  }

  on(handle: string, listener: (answer: Tree) => void): () => void {
    if (handle.startsWith('signal:')) {
      let byTag = this.replica.signalSubs.get(this.agent);
      if (!byTag) {
        byTag = new Map();
        this.replica.signalSubs.set(this.agent, byTag);
      }
      const tag = handle.slice('signal:'.length);
      let set = byTag.get(tag);
      if (!set) {
        set = new Set();
        byTag.set(tag, set);
      }
      set.add(listener);
      return () => set!.delete(listener);
    }
    let set = this.replica.listeners.get(handle);
    if (!set) {
      set = new Set();
      this.replica.listeners.set(handle, set);
    }
    set.add(listener);
    return () => set!.delete(listener);
  }

  // ---- dispatch ----

  private async dispatch(signal: Tree): Promise<Tree> {
    if (this.replica.pullError !== undefined) await this.pullInitial();
    if (this.replica.pullError !== undefined) {
      // an empty answer would say "there is nothing here"
      return refusal('unavailable', 'SCOPE', `the stored links cannot be read: ${this.replica.pullError}`);
    }
    const author = signal.provenance?.author;
    if (author !== undefined && author !== this.agent) {
      return refusal('not-allowed', 'AUTHOR',
        `scope hosts only statements by ${this.agent}`);
    }
    switch (signal.symbol) {
      case S.ASK: return this.onAsk(signal);
      case S.EMIT: return this.onEmit(signal);
      case S.DESCRIBE: return this.onDescribe(signal);
      case S.CANCEL: return this.onCancel(signal);
      case S.SIGNAL: return this.onSignal(signal);
      case S.RESOLVE: return refusal('not-supported', 'RESOLVE',
        'a link language stores links, not addressed expressions');
      default:
        return refusal('invalid', 'SIGNAL', `unknown signal ${signal.symbol}`);
    }
  }

  protected checkScope(tree: Tree): Tree | undefined {
    const scope = child(tree, S.SCOPE);
    if (scope !== undefined && scope.value !== this.address) {
      return refusal('invalid', 'SCOPE', `expected ${this.address}`);
    }
    return undefined;
  }

  // ---- ASK ----

  private onAsk(signal: Tree): Tree {
    for (const c of signal.children ?? []) {
      if (!([S.SCOPE, S.PATTERN, S.ENVELOPE, S.LIVE] as string[]).includes(c.symbol)) {
        return refusal('not-supported', `ASK/${c.symbol}`);
      }
    }
    const badScope = this.checkScope(signal);
    if (badScope) return badScope;
    const patternNode = child(signal, S.PATTERN);
    if (patternNode === undefined || typeof patternNode.value !== 'string') {
      return refusal('invalid', 'ASK/PATTERN', 'a string PATTERN is required');
    }
    const env = child(signal, S.ENVELOPE);
    const live = child(signal, S.LIVE) !== undefined;

    const answer = this.runQuery(patternNode.value, env, this.agent);
    if (answer.symbol === S.REFUSAL) return answer;
    const kids = answer.children ?? [];
    if (live) {
      const handle = `live-${++this.replica.handleCounter}`;
      const contentHash = answerHash({ ...answer, children: kids });
      this.replica.live.set(handle, {
        handle, pattern: patternNode.value, envelope: env,
        agent: this.agent, lastHash: contentHash,
      });
      return t(S.MATCHES, undefined, t(S.HANDLE, handle), ...kids);
    }
    return answer;
  }

  /** Pattern + envelope -> MATCHES or REFUSAL over the pool's trees. */
  private runQuery(pattern: string, env: Tree | undefined, self: string): Tree {
    const records = this.candidates();
    const linkByProv = new Map<string, LinkExpression>();
    if (this.verify !== undefined) {
      for (const l of this.replica.pool.links.values()) linkByProv.set(provKey(l), l);
    }
    const ctx: MatchCtx = {
      self,
      ...(this.hasRole !== undefined ? { hasRole: this.hasRole } : {}),
      ...(this.verify !== undefined ? {
        level: (node) => {
          // the node reports `verified` only when its effective
          // provenance points at a pool link this replica's verify
          // hook accepts; otherwise it keeps its face level
          const prov = effectiveProvenance(node);
          if (prov === null) return 'unsigned';
          const proofNode = findChild(prov, SYMBOLS.PROOF);
          if (proofNode === null) return provenanceLevel(node);
          const key = provKeyOf(
            provenanceField(prov, SYMBOLS.AUTHOR) ?? '',
            provenanceField(prov, SYMBOLS.TIME) ?? '',
            provenanceField(proofNode, SYMBOLS.PROOF_SIGNATURE) ?? '');
          const l = linkByProv.get(key);
          return l !== undefined && this.verify!(l) ? 'verified' : provenanceLevel(node);
        },
      } : {}),
    };
    const r = askRecords(this.replica.sem, pattern, env, records, ctx, {
      createdAt: rec => rec.tree.provenance?.time,
      updatedAt: rec => updatedAtOf(rec),
      shapeName: rec => shapeNameOf(this.replica.pool, rec),
    });
    if (!r.ok) return r.refusal;
    return t(S.MATCHES, undefined, ...r.value);
  }

  /** What an ASK scans: the pool's instance trees, plus the port's
   *  volatile facts as PEER / REVISION records (spec 6.8's reading of
   *  peers and current-revision). */
  private candidates(): PoolRecord[] {
    const out = this.replica.pool.records();
    let seq = out.length;
    for (const did of this.replica.remotePeers) {
      out.push({
        address: `peer:${did}`,
        tree: t('PEER', did, t('AGENT', did), t('ONLINE', true)),
        seq: seq++,
      });
    }
    if (this.replica.lastRevision !== null) {
      out.push({
        address: 'self://revision',
        tree: t('REVISION', this.replica.lastRevision),
        seq: seq++,
      });
    }
    return out;
  }

  // ---- EMIT ----

  private async onEmit(signal: Tree): Promise<Tree> {
    const emitter = signal.provenance?.author ?? this.agent;
    const now = this.clock();

    // collect ops + EXPECT (BATCH flattened in planEmit)
    const expects: Tree[] = [];
    const collect = (c: Tree): Tree | undefined => {
      if (c.symbol === S.BATCH) {
        for (const b of c.children ?? []) {
          const r = collect(b);
          if (r) return r;
        }
        return undefined;
      }
      if (c.symbol === S.EXPECT) expects.push(c);
      return undefined;
    };
    for (const c of signal.children ?? []) {
      if (c.symbol === S.SCOPE) continue;
      const r = collect(c);
      if (r) return r;
    }
    const badScope = this.checkScope(signal);
    if (badScope) return badScope;

    for (const e of expects) {
      const r = this.checkExpect(e);
      if (r) return r;
    }

    const planned = await planEmit(
      this.replica.pool, signal.children ?? [], emitter, now, this.sign,
      () => this.nextAddr(),
    );
    if (!planned.ok) return planned.refusal;
    const { ids, ...diff } = planned.value;
    if (diff.additions.length > 0 || diff.removals.length > 0) {
      try {
        await this.replica.port.commit(diff);
      } catch (e) {
        return refusal('unavailable', 'EMIT/commit', errorMessage(e));
      }
      // the executor pattern: the language does not echo the committed
      // diff back — the committing replica applies it locally
      this.inboundDiff(diff);
    }
    return receipt(...ids);
  }

  /** A new instance address. Two replicas cannot agree on a counter, so the
   *  default is random: equal addresses would merge two records into one. */
  private nextAddr(): string {
    let addr: string;
    do addr = this.mint(); while (this.replica.pool.has(addr));
    return addr;
  }

  private checkExpect(e: Tree): Tree | undefined {
    const hashNode = child(e, S.HASH);
    if (hashNode === undefined || typeof hashNode.value !== 'string') {
      return refusal('invalid', 'EXPECT/HASH', 'EXPECT needs a HASH value');
    }
    const patternNode = child(e, S.PATTERN);
    const handleNode = child(e, S.HANDLE);
    let actual: string;
    if (patternNode !== undefined && typeof patternNode.value === 'string') {
      const answer = this.runQuery(patternNode.value, undefined, this.agent);
      if (answer.symbol === S.REFUSAL) return answer;
      actual = contentHash(answer);
    } else if (handleNode !== undefined && typeof handleNode.value === 'string') {
      const live = this.replica.live.get(handleNode.value);
      if (live === undefined) {
        return refusal('invalid', 'EXPECT/HANDLE', `no live ask '${handleNode.value}'`);
      }
      actual = live.lastHash;
    } else {
      return refusal('invalid', 'EXPECT', 'EXPECT needs a PATTERN or a HANDLE');
    }
    if (actual !== hashNode.value) {
      return refusal('invalid', 'EXPECT',
        `answer moved: expected hash ${hashNode.value}, current ${actual}`);
    }
    return undefined;
  }

  // ---- live re-answers ----

  protected reanswer(): void {
    for (const live of this.replica.live.values()) {
      const answer = this.runQuery(live.pattern, live.envelope, live.agent);
      if (answer.symbol === S.REFUSAL) continue;
      const h = contentHash(answer);
      if (h === live.lastHash) continue;
      live.lastHash = h;
      const pushed = t(S.MATCHES, undefined, t(S.HANDLE, live.handle), ...(answer.children ?? []));
      for (const l of this.replica.listeners.get(live.handle) ?? []) {
        l(pushed);
      }
    }
  }

  // ---- CANCEL ----

  private onCancel(signal: Tree): Tree {
    const kids = signal.children ?? [];
    const handle = child(signal, S.HANDLE);
    if (handle === undefined || typeof handle.value !== 'string' || kids.length !== 1) {
      return refusal('invalid', 'CANCEL', 'CANCEL takes exactly one HANDLE');
    }
    if (!this.replica.live.delete(handle.value)) {
      return refusal('invalid', 'CANCEL/HANDLE', `no live ask '${handle.value}'`);
    }
    return t(S.RECEIPT, undefined, t(S.HANDLE, handle.value));
  }

  // ---- SIGNAL (telepresence) ----

  private async onSignal(signal: Tree): Promise<Tree> {
    const badScope = this.checkScope(signal);
    if (badScope) return badScope;
    const port = this.replica.port;
    if (port.sendBroadcast === undefined && port.sendSignal === undefined) {
      return refusal('not-supported', 'SIGNAL', 'the port exposes no telepresence');
    }
    const tag = get(signal, S.TAG);
    if (typeof tag !== 'string') {
      return refusal('invalid', 'SIGNAL/TAG', 'SIGNAL needs a TAG');
    }
    const payload = child(signal, S.PAYLOAD);
    const payloadTree = payload?.children?.[0] ?? payload;
    if (payloadTree === undefined) {
      return refusal('invalid', 'SIGNAL/PAYLOAD', 'SIGNAL needs a PAYLOAD');
    }
    const to = get(signal, S.TO);
    if (to !== undefined && typeof to !== 'string') {
      return refusal('invalid', 'SIGNAL/TO', 'TO takes an agent id');
    }
    const emitter = signal.provenance?.author ?? this.agent;
    const links = [{
      source: 'ad4m://self',
      predicate: `ad4m://signal/${encodeURIComponent(tag)}`,
      target: `literal:string:${encodeURIComponent(JSON.stringify(stripProv(payloadTree)))}`,
    }];
    // directed signals keep the recipient on a second link — the
    // PerspectiveExpression itself has no TO field to carry it in
    if (to !== undefined) {
      links.push({ source: 'ad4m://self', predicate: 'ad4m://signal_to', target: to });
    }
    const expr: PerspectiveExpression = {
      author: emitter,
      timestamp: this.clock(),
      data: { links },
    };
    try {
      if (to !== undefined) {
        if (port.sendSignal === undefined) {
          return refusal('not-supported', 'SIGNAL/TO', 'the port exposes no directed signals');
        }
        await port.sendSignal(to, expr);
      } else {
        if (port.sendBroadcast === undefined) {
          return refusal('not-supported', 'SIGNAL', 'the port exposes no broadcast');
        }
        await port.sendBroadcast(expr);
      }
    } catch (e) {
      return refusal('unavailable', 'SIGNAL', errorMessage(e));
    }
    return receipt();
  }

  /** A delivered signal: tag + payload from the signal link, provenance
   *  = the expression's author/time (+`via` this scope — the signal
   *  rode a host, level `hosted` unless a proof rode along). The
   *  routing hint is the sender's `ad4m://signal_to` link; a sender
   *  that left it out is routed by the recipient the delivery
   *  addressed. */
  private inboundSignal(expr: PerspectiveExpression, recipientDid?: string): void {
    const links = expr.data.links;
    const sigLink = links.find(l =>
      typeof l.predicate === 'string' && l.predicate.startsWith('ad4m://signal/'));
    if (sigLink === undefined) return;
    const tag = decodeURIComponent(sigLink.predicate!.slice('ad4m://signal/'.length));
    const decoded = decodeLiteral(sigLink.target);
    let tree: Tree | undefined;
    if (typeof decoded === 'string') {
      try { tree = JSON.parse(decoded) as Tree; } catch { tree = undefined; }
    }
    if (tree === undefined) return;
    const toLink = links.find(l => l.predicate === 'ad4m://signal_to');
    const to = toLink?.target ?? recipientDid;
    const prov: Provenance = { author: expr.author, time: expr.timestamp, via: this.address };
    const received: Tree = { ...tree, provenance: prov };
    for (const [agent, byTag] of this.replica.signalSubs) {
      if (agent === expr.author) continue;
      if (to !== undefined && agent !== to) continue;
      for (const l of byTag.get(tag) ?? []) l(cloneTree(received));
    }
  }

  // ---- DESCRIBE ----

  private onDescribe(signal: Tree): Tree {
    for (const c of signal.children ?? []) {
      if (c.symbol !== S.SCOPE) {
        return refusal('not-supported', `DESCRIBE/${c.symbol}`);
      }
    }
    const badScope = this.checkScope(signal);
    if (badScope) return badScope;
    const pool = this.replica.pool;

    const symbolTable = t(S.SYMBOL_TABLE, undefined,
      ...pool.catalog.symbols().map(name => t(S.SYMBOL, name)));
    const dna = t(S.SOCIAL_DNA, undefined, symbolTable,
      ...[...pool.shapes.values()].map(s => cloneTree(s.def)));
    const caps = t(S.CAPABILITIES, undefined,
      t(S.PATTERN, undefined,
        ...['SEQUENCE', 'ALTERNATION', 'REPETITION', 'NEGATION', 'ANY', 'WALK',
            'VALUE_SET', 'CAPTURES', 'PROVENANCE', 'CONTAINS', 'RANGES',
            'STRING_RANGES'].map(s => t(s))),
      t(S.ENVELOPE, undefined,
        t(S.ORDER), t(S.LIMIT), t(S.OFFSET), t(S.COUNT),
        t('MULTI_ORDER'), t('PER_CAPTURE')),
      t(S.LIVE), t(S.EXPECT),
      t('MULTI_AGENT'), t('COEXISTING_VALUES'),
      ...(this.replica.port.sendBroadcast !== undefined || this.replica.port.sendSignal !== undefined
        ? [t(S.SIGNAL)] : []),
      ...(this.verify !== undefined ? [t('VERIFIED')] : []),
      t('LEVELS', undefined, t('UNSIGNED'), t('SIGNED')),
      t('ENFORCEMENT', 'none'));
    return t(S.DESCRIPTION, undefined, dna, caps);
  }
}

// ---- helpers ----

function provKeyOf(author: string, time: string, signature: string): string {
  return `${author}||${time}||${signature}`;
}

function provKey(l: LinkExpression): string {
  return provKeyOf(l.author, l.timestamp, l.proof?.signature ?? '');
}

function updatedAtOf(rec: PoolRecord): string | undefined {
  let latest = rec.tree.provenance?.time;
  for (const c of rec.tree.children ?? []) {
    const time = c.provenance?.time;
    if (time !== undefined && (latest === undefined || time > latest)) latest = time;
  }
  return latest;
}

function shapeNameOf(pool: LinkPool, rec: PoolRecord): string {
  return pool.shapes.get(rec.tree.symbol)?.entry.name ?? rec.tree.symbol;
}

function stripProv(t_: Tree): Tree {
  const out: Tree = { symbol: t_.symbol };
  if (t_.value !== undefined) out.value = t_.value;
  if (t_.children !== undefined) out.children = t_.children.map(stripProv);
  return out;
}

function contentHash(answer: Tree): string {
  return answerHash({
    ...answer,
    children: (answer.children ?? []).filter(c => c.symbol !== S.HANDLE),
  });
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function monotonicClock(): () => string {
  let last = 0;
  return () => {
    last = Math.max(Date.now(), last + 1);
    return new Date(last).toISOString();
  };
}
