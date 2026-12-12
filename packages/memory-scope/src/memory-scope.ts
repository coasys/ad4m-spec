/**
 * MemoryScope — a reference Scope kept in memory.
 *
 * Runs ASK (pattern via ceptr-js + top-level `~` `<` `>` value tests as
 * post-filters, envelope order/limit/offset/count, per-capture FOR,
 * LIVE re-answers), EMIT (shape installs, flow installs, CREATE/
 * UPDATE/DELETE instances, RUN starts, PROPOSE/ACCEPT/REJECT, BATCH
 * all-or-nothing, EXPECT), DESCRIBE, CANCEL, SIGNAL (tag fan-out to
 * other views, TO-directed or broadcast) and RESOLVE (an in-memory
 * content-addressed `mem:` language). Everything else the spec names
 * — `#` counts, nested value tests, the home-scope verbs — is refused
 * `not-supported` with WHAT, never dropped silently.
 *
 * One agent per view: a signal whose provenance names an author other
 * than the view's agent is refused `not-allowed`. `scope.as(agentId)`
 * returns another view on the SAME store — how a multi-agent group is
 * exercised (flows need more than one author). Handles and live asks
 * live on the store, so a handle minted through one view pushes to
 * listeners subscribed through any view.
 */

import {
  type Tree, type TreeValue, type Scope, type Provenance,
  t, child, get, cloneTree, treeEqual, answerHash,
  S, refusal, receipt, matchNode,
  SD, symbolName, shapeName, FIELD_TYPES, READ_RULES,
  readFlowDef, initialFlowState, flowStateOf, flowTransition, actionOpOf,
  type FlowDef,
} from '@ad4m-spec/core';
import {
  createBindingTable, installShapeSymbols, toSem,
  scanUnsupported, captureNames, parsePattern, matchTree,
  splitValueTests, valueTest, type ValueTest, type SemTable,
} from '@ad4m-spec/ceptr-binding';
import {
  type StoredFlow, type StoredRun, type StoredProposal, type RunFold,
  foldRun, runTree, proposalVoters, consensusMet,
} from './flow.js';

export interface MemoryScopeOptions {
  /** Agent id this scope belongs to (ctx.self for `by:$self`). */
  agent: string;
  /** The scope's own address — SCOPE children are checked against it. */
  address?: string;
  /** Injectable clock -> ISO 8601 time (tests drive it). */
  clock?: () => string;
  /** Optional role lookup for `by:@ROLE` clauses; FROM_ROLE patterns in
   *  flows evaluate against the store itself regardless. */
  hasRole?: (author: string, role: string) => boolean;
  /** A shared store — `as()` views and multi-scope tests pass one in. */
  store?: ScopeStore;
}

interface FieldMeta {
  symbol: string;
  name: string;
  kind: 'property' | 'relation';
  type?: string;
  required: boolean;
  many: boolean;
}

interface ShapeEntry {
  name: string;
  symbol: string;
  fields: Map<string, FieldMeta>;
  required: Set<string>;
  def: Tree;
}

export interface StoredInstance {
  address: string;
  tree: Tree;
  seq: number;
}

interface LiveAsk {
  handle: string;
  pattern: string;
  envelope?: Tree;
  /** The view's agent — `by:$self` in the pattern resolves against it. */
  agent: string;
  /** contentHash of the last answer sent for this ask. */
  lastHash: string;
}

interface OrderClause {
  key: string;
  descending: boolean;
}

/** Per-capture clip from `FOR <capture> (ORDER…, LIMIT, OFFSET)` —
 *  `created` / `updated` order a capture's statement children by their
 *  provenance time. */
interface ForClip {
  orderKey?: 'created' | 'updated';
  descending: boolean;
  limit?: number;
  offset?: number;
}

interface ParsedEnvelope {
  orders: OrderClause[];
  limit?: number;
  offset?: number;
  count: boolean;
  forClips: Map<string, ForClip>;
}

/** Everything mutable a set of `as()` views shares. */
export interface ScopeStore {
  sem: SemTable;
  shapes: Map<string, ShapeEntry>;
  instances: Map<string, StoredInstance>;
  flows: Map<string, StoredFlow>;
  runs: Map<string, StoredRun>;
  live: Map<string, LiveAsk>;
  listeners: Map<string, Set<(answer: Tree) => void>>;
  /** Signal listeners per viewing agent: agent -> tag -> listeners.
   *  `view.on('signal:<tag>', l)` registers here; a SIGNAL is delivered
   *  to every OTHER agent's subscription on its tag (or TO-directed). */
  signalSubs: Map<string, Map<string, Set<(answer: Tree) => void>>>;
  /** RESOLVE store: `mem:` language blobs, content-addressed. */
  blobs: Map<string, { tree: Tree; prov: Provenance }>;
  instanceCounter: number;
  handleCounter: number;
  seqCounter: number;
  runCounter: number;
  proposalCounter: number;
}

export function newStore(): ScopeStore {
  return {
    sem: createBindingTable(),
    shapes: new Map(),
    instances: new Map(),
    flows: new Map(),
    runs: new Map(),
    live: new Map(),
    listeners: new Map(),
    signalSubs: new Map(),
    blobs: new Map(),
    instanceCounter: 0,
    handleCounter: 0,
    seqCounter: 0,
    runCounter: 0,
    proposalCounter: 0,
  };
}

/** The mutable maps an EMIT batch shadows (all-or-nothing). */
export interface Shadow {
  instances: Map<string, StoredInstance>;
  shapes: Map<string, ShapeEntry>;
  flows: Map<string, StoredFlow>;
  runs: Map<string, StoredRun>;
}

const KNOWN_UNIMPLEMENTED_OPS = new Set([
  'JOIN', 'LEAVE', 'PUBLISH',
]);
const DEFINITION_SYMBOLS: Set<string> = new Set([
  SD.SHAPE, SD.VIEW, SD.SOCIAL_DNA,
]);

export function createMemoryScope(opts: MemoryScopeOptions): Scope {
  return new MemoryScope(opts);
}

export class MemoryScope implements Scope {
  protected readonly agent: string;
  protected readonly address: string;
  protected readonly clock: () => string;
  protected readonly hasRole?: (author: string, role: string) => boolean;
  protected readonly store: ScopeStore;

  constructor(opts: MemoryScopeOptions) {
    this.agent = opts.agent;
    this.address = opts.address ?? 'mem://scope';
    this.clock = opts.clock ?? (() => new Date().toISOString());
    this.hasRole = opts.hasRole;
    this.store = opts.store ?? newStore();
  }

  /** Another agent's view on the same store. */
  as(agentId: string): Scope {
    return new MemoryScope({
      agent: agentId, address: this.address, clock: this.clock,
      ...(this.hasRole !== undefined ? { hasRole: this.hasRole } : {}),
      store: this.store,
    });
  }

  on(handle: string, listener: (answer: Tree) => void): () => void {
    // `signal:<tag>` handles subscribe this view's agent to a tag's
    // signals; every other handle is a live-ask channel (store-wide).
    if (handle.startsWith('signal:')) {
      let byTag = this.store.signalSubs.get(this.agent);
      if (!byTag) {
        byTag = new Map();
        this.store.signalSubs.set(this.agent, byTag);
      }
      let set = byTag.get(handle.slice('signal:'.length));
      if (!set) {
        set = new Set();
        byTag.set(handle.slice('signal:'.length), set);
      }
      set.add(listener);
      return () => set!.delete(listener);
    }
    let set = this.store.listeners.get(handle);
    if (!set) {
      set = new Set();
      this.store.listeners.set(handle, set);
    }
    set.add(listener);
    return () => set!.delete(listener);
  }

  async send(signal: Tree): Promise<Tree> {
    return this.dispatch(signal);
  }

  // ---- dispatch ----

  private dispatch(signal: Tree): Tree {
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
      case S.RESOLVE: return this.onResolve(signal);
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
      const handle = `live-${++this.store.handleCounter}`;
      const contentHash = answerHash({ ...answer, children: kids });
      this.store.live.set(handle, {
        handle, pattern: patternNode.value, envelope: env,
        agent: this.agent, lastHash: contentHash,
      });
      return t(S.MATCHES, undefined, t(S.HANDLE, handle), ...kids);
    }
    return answer;
  }

  /**
   * Pattern + envelope -> MATCHES (without HANDLE) or REFUSAL.
   * Shared by ASK, live re-answers and EXPECT.
   *
   * `~`/`<`/`<=`/`>`/`>=` value tests are split off the top-level
   * children group first (ceptr-js cannot parse them); an instance then
   * matches when the stripped semtrex matches AND every extracted test
   * holds on one of its children. Nested value tests stay in the text —
   * `scanUnsupported` refuses them honestly.
   */
  private runQuery(pattern: string, env: Tree | undefined, self: string): Tree {
    const { pattern: stripped, tests } = splitValueTests(pattern);
    const unsup = scanUnsupported(stripped);
    if (unsup !== null) {
      return refusal('not-supported', `PATTERN/${unsup}`, `pattern feature '${unsup}' not run here`);
    }

    let stx;
    try {
      stx = parsePattern(this.store.sem, stripped);
    } catch (e) {
      return refusal('invalid', 'PATTERN', (e as Error).message);
    }

    const parsedEnv = this.parseEnvelope(env, captureNames(stripped));
    if ('symbol' in parsedEnv) return parsedEnv; // REFUSAL

    const ctx = { self, hasRole: this.hasRole };
    const matched: { rec: StoredInstance; captures: Tree[]; capByName: Map<string, Tree> }[] = [];
    for (const rec of this.candidates()) {
      const caps = matchTree(this.store.sem, stx, toSem(rec.tree, this.store.sem), ctx);
      if (caps === null) continue;
      if (tests.length > 0 && !this.testsHold(rec, tests)) continue;
      const capTrees: Tree[] = [];
      const capByName = new Map<string, Tree>();
      for (const cap of caps) {
        const node = cap.author !== undefined
          ? t(cap.name, cap.author)
          : t(cap.name, undefined, ...cap.nodes.map(cloneTree));
        capTrees.push(node);
        capByName.set(cap.name, node);
      }
      matched.push({ rec, captures: capTrees, capByName });
    }

    // FOR: order/limit/offset one capture's statement children
    for (const [capName, clip] of parsedEnv.forClips) {
      for (const m of matched) {
        const cap = m.capByName.get(capName);
        if (cap === undefined || cap.children === undefined) continue;
        let kids = cap.children;
        if (clip.orderKey !== undefined) {
          const dir = clip.descending ? -1 : 1;
          kids = kids.map((node, i) => ({ node, i }))
            .sort((a, b) => {
              const ta = a.node.provenance?.time ?? '';
              const tb = b.node.provenance?.time ?? '';
              const cmp = ta === tb ? a.i - b.i : ta < tb ? -1 : 1;
              return cmp * dir;
            })
            .map(x => x.node);
        }
        if (clip.offset) kids = kids.slice(clip.offset);
        if (clip.limit !== undefined) kids = kids.slice(0, clip.limit);
        cap.children = kids;
      }
    }

    if (parsedEnv.orders.length > 0) {
      const orders = parsedEnv.orders;
      const keyOf = (m: typeof matched[number], key: string): TreeValue | undefined => {
        if (key === 'created') return this.createdAt(m.rec);
        if (key === 'updated') return this.updatedAt(m.rec);
        const cap = m.capByName.get(key);
        if (cap === undefined) return undefined;
        if (cap.value !== undefined) return cap.value;
        return cap.children?.[0]?.value;
      };
      matched.sort((a, b) => {
        for (const o of orders) {
          const ka = keyOf(a, o.key), kb = keyOf(b, o.key);
          if (ka === undefined && kb === undefined) continue;
          if (ka === undefined) return 1;  // missing key sorts last either way
          if (kb === undefined) return -1;
          let cmp: number;
          if (typeof ka === 'number' && typeof kb === 'number') cmp = ka - kb;
          else cmp = String(ka) < String(kb) ? -1 : String(ka) > String(kb) ? 1 : 0;
          if (cmp !== 0) return cmp * (o.descending ? -1 : 1);
        }
        // all keys tied: the last key's direction decides insertion order
        const lastDir = orders[orders.length - 1].descending ? -1 : 1;
        return (a.rec.seq - b.rec.seq) * lastDir;
      });
    }

    const total = matched.length;
    let list = matched;
    if (parsedEnv.offset) list = list.slice(parsedEnv.offset);
    if (parsedEnv.limit !== undefined) list = list.slice(0, parsedEnv.limit);

    const kids: Tree[] = [];
    if (parsedEnv.count) kids.push(t(S.TOTAL, total));
    for (const m of list) {
      kids.push(matchNode(m.rec.address, this.shapeNameOf(m.rec), m.captures, m.rec.tree.provenance));
    }
    return t(S.MATCHES, undefined, ...kids);
  }

  /** What an ASK scans: stored instances plus every run's derived tree
   *  (state folded fresh — a `/RUN` pattern then sees current state,
   *  instances and proposals; other patterns simply never match runs). */
  private candidates(): StoredInstance[] {
    const out = [...this.store.instances.values()];
    for (const run of this.store.runs.values()) {
      const flow = this.store.flows.get(run.flowSymbol);
      if (flow === undefined) continue;
      out.push({
        address: run.address,
        tree: runTree(run, flow, this.foldState(run, flow).state,
          { mayAccept: (to) => this.mayAccept(flow.def, to) }),
        seq: run.seq,
      });
    }
    return out;
  }

  /** May this scope's agent accept a proposal into `toState`? The
   *  state's CONSENSUS_RULE decides: absent or role-free rules leave
   *  accepting open to every agent. */
  private mayAccept(def: FlowDef, toState: string): boolean {
    const role = flowStateOf(def, toState)?.consensus?.fromRole;
    if (role === undefined) return true;
    return this.roleMembers(role).has(this.agent)
      || (this.hasRole?.(this.agent, role) ?? false);
  }

  /** Derived fold of one run — folded over proposals right now.
   *  `instances` lets a batch shadow read instances staged in its EMIT. */
  private foldState(
    run: StoredRun, flow: StoredFlow,
    instances: Map<string, StoredInstance> = this.store.instances,
  ): RunFold {
    const reqCache = new Map<string, boolean>();
    const roleCache = new Map<string, Set<string>>();
    const rec = instances.get(run.instance);
    return foldRun(
      run, flow,
      (pattern) => {
        const hit = reqCache.get(pattern);
        if (hit !== undefined) return hit;
        const ok = rec !== undefined && this.patternMatches(pattern, rec.tree);
        reqCache.set(pattern, ok);
        return ok;
      },
      (author, rolePattern) => {
        let members = roleCache.get(rolePattern);
        if (members === undefined) {
          members = this.roleMembers(rolePattern);
          roleCache.set(rolePattern, members);
        }
        return members.has(author) || (this.hasRole?.(author, rolePattern) ?? false);
      },
    );
  }

  /** Does `pattern` match `tree`? (REQUIRES guards — parse errors mean
   *  "does not match", the pattern was validated at install anyway.) */
  private patternMatches(pattern: string, tree: Tree): boolean {
    try {
      const stx = parsePattern(this.store.sem, pattern);
      return matchTree(this.store.sem, stx, toSem(tree, this.store.sem),
        { self: this.agent, hasRole: this.hasRole }) !== null;
    } catch {
      return false;
    }
  }

  /** Members of a FROM_ROLE pattern: agents captured under `did` /
   *  `agent` names, plus AGENT children of matching instances. */
  private roleMembers(pattern: string): Set<string> {
    const members = new Set<string>();
    let stx;
    try {
      stx = parsePattern(this.store.sem, pattern);
    } catch {
      return members;
    }
    const ctx = { self: this.agent, hasRole: this.hasRole };
    for (const rec of this.store.instances.values()) {
      const caps = matchTree(this.store.sem, stx, toSem(rec.tree, this.store.sem), ctx);
      if (caps === null) continue;
      for (const cap of caps) {
        const name = cap.name.toLowerCase();
        if (name === 'did' || name === 'agent') {
          if (typeof cap.author === 'string') members.add(cap.author);
          for (const n of cap.nodes ?? []) {
            if (typeof n.value === 'string') members.add(n.value);
          }
        }
      }
      for (const c of rec.tree.children ?? []) {
        if (c.symbol === 'AGENT' && typeof c.value === 'string') members.add(c.value);
      }
    }
    return members;
  }

  /** Every extracted `F<op>v` test holds when some child of the instance
   *  has that symbol and a value passing the test. */
  private testsHold(rec: StoredInstance, tests: ValueTest[]): boolean {
    return tests.every(test =>
      (rec.tree.children ?? []).some(c => c.symbol === test.field && valueTest(c.value, test)));
  }

  private parseEnvelope(env: Tree | undefined, caps: string[]): ParsedEnvelope | Tree {
    const out: ParsedEnvelope = { orders: [], count: false, forClips: new Map() };
    if (env === undefined) return out;
    for (const c of env.children ?? []) {
      switch (c.symbol) {
        case S.ORDER: {
          const clause = this.parseOrderClause(c, key =>
            key === 'created' || key === 'updated' || caps.includes(key)
              ? undefined : `no such capture or key '${key}'`);
          if ('symbol' in clause) return clause;
          out.orders.push(clause);
          break;
        }
        case S.LIMIT:
          if (typeof c.value !== 'number' || c.value < 0) {
            return refusal('invalid', 'ENVELOPE/LIMIT', 'LIMIT needs a non-negative number');
          }
          out.limit = c.value;
          break;
        case S.OFFSET:
          if (typeof c.value !== 'number' || c.value < 0) {
            return refusal('invalid', 'ENVELOPE/OFFSET', 'OFFSET needs a non-negative number');
          }
          out.offset = c.value;
          break;
        case S.COUNT:
          out.count = true;
          break;
        case S.FOR: {
          if (typeof c.value !== 'string' || !caps.includes(c.value)) {
            return refusal('invalid', 'ENVELOPE/FOR', `no such capture '${String(c.value)}'`);
          }
          const clip: ForClip = { descending: false };
          for (const f of c.children ?? []) {
            if (f.symbol === S.ORDER) {
              const clause = this.parseOrderClause(f, key =>
                key === 'created' || key === 'updated' ? undefined
                  : `FOR orders capture statements by created/updated, not '${key}'`);
              if ('symbol' in clause) return clause;
              clip.orderKey = clause.key as 'created' | 'updated';
              clip.descending = clause.descending;
            } else if (f.symbol === S.LIMIT) {
              if (typeof f.value !== 'number' || f.value < 0) {
                return refusal('invalid', 'ENVELOPE/FOR/LIMIT', 'LIMIT needs a non-negative number');
              }
              clip.limit = f.value;
            } else if (f.symbol === S.OFFSET) {
              if (typeof f.value !== 'number' || f.value < 0) {
                return refusal('invalid', 'ENVELOPE/FOR/OFFSET', 'OFFSET needs a non-negative number');
              }
              clip.offset = f.value;
            } else {
              return refusal('not-supported', `ENVELOPE/FOR/${f.symbol}`);
            }
          }
          out.forClips.set(c.value, clip);
          break;
        }
        default:
          return refusal('not-supported', `ENVELOPE/${c.symbol}`);
      }
    }
    return out;
  }

  /** One ORDER node → {key, descending}, or a REFUSAL when KEY/DIRECTION
   *  fail `keyCheck` (returns a message string, or undefined when ok). */
  private parseOrderClause(
    c: Tree, keyCheck: (key: string) => string | undefined,
  ): OrderClause | Tree {
    const key = get(c, S.KEY);
    if (typeof key !== 'string') {
      return refusal('invalid', 'ENVELOPE/ORDER/KEY', 'ORDER needs a KEY');
    }
    const badKey = keyCheck(key);
    if (badKey !== undefined) {
      return refusal('invalid', 'ENVELOPE/ORDER/KEY', badKey);
    }
    const dir = get(c, S.DIRECTION);
    if (dir !== undefined && dir !== 'ascending' && dir !== 'descending') {
      return refusal('invalid', 'ENVELOPE/ORDER/DIRECTION', `bad direction '${dir}'`);
    }
    return { key, descending: dir === 'descending' };
  }

  private shapeNameOf(rec: StoredInstance): string {
    const entry = this.store.shapes.get(rec.tree.symbol);
    return entry?.name ?? rec.tree.symbol;
  }

  private createdAt(rec: StoredInstance): string | undefined {
    return rec.tree.provenance?.time;
  }

  private updatedAt(rec: StoredInstance): string | undefined {
    let latest = rec.tree.provenance?.time;
    for (const c of rec.tree.children ?? []) {
      const time = c.provenance?.time;
      if (time !== undefined && (latest === undefined || time > latest)) latest = time;
    }
    return latest;
  }

  // ---- EMIT ----

  private onEmit(signal: Tree): Tree {
    const emitter = signal.provenance?.author ?? this.agent;
    const now = this.clock();

    const ops: Tree[] = [];
    const expects: Tree[] = [];
    const collect = (c: Tree): Tree | undefined => {
      if (c.symbol === S.BATCH) {
        for (const b of c.children ?? []) {
          const r = collect(b);
          if (r) return r;
        }
        return undefined;
      }
      if (c.symbol === S.EXPECT) { expects.push(c); return undefined; }
      ops.push(c);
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

    // all-or-nothing: apply against a shadow, commit on success
    const shadow: Shadow = {
      instances: new Map(this.store.instances),
      shapes: new Map(this.store.shapes),
      flows: new Map(this.store.flows),
      runs: new Map(this.store.runs),
    };
    const ids: string[] = [];
    for (const op of ops) {
      const r = this.applyOp(op, shadow, emitter, now, ids);
      if (r) return r;
    }
    this.store.instances = shadow.instances;
    this.store.shapes = shadow.shapes;
    this.store.flows = shadow.flows;
    this.store.runs = shadow.runs;

    this.applyFlowActions(now);
    this.reanswer();
    return receipt(...ids);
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
      const live = this.store.live.get(handleNode.value);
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

  protected nextAddr(): string {
    return `mem://${++this.store.instanceCounter}`;
  }

  protected applyOp(
    op: Tree,
    shadow: Shadow,
    emitter: string,
    now: string,
    ids: string[],
  ): Tree | undefined {
    switch (op.symbol) {
      case S.CREATE: return this.applyCreate(op, shadow, emitter, now, ids);
      case S.UPDATE: return this.applyUpdate(op, shadow, emitter, now);
      case S.DELETE: return this.applyDelete(op, shadow.instances);
      case 'PROPOSE': return this.applyPropose(op, shadow, emitter, now, ids);
      case 'ACCEPT': return this.applyAccept(op, shadow, emitter, now, ids);
      case 'REJECT': return this.applyReject(op, shadow, emitter, now, ids);
      default:
        if (KNOWN_UNIMPLEMENTED_OPS.has(op.symbol)) {
          return refusal('not-supported', `EMIT/${op.symbol}`);
        }
        return refusal('invalid', `EMIT/${op.symbol}`, 'unknown EMIT op');
    }
  }

  protected applyCreate(
    op: Tree,
    shadow: Shadow,
    emitter: string,
    now: string,
    ids: string[],
  ): Tree | undefined {
    const first = op.children?.[0];
    if (first === undefined) {
      return refusal('invalid', 'CREATE', 'CREATE needs a SHAPE child');
    }
    if (first.symbol === SD.FLOW) {
      return this.installFlow(first, shadow.flows);
    }
    if (first.symbol === SD.RUN) {
      return this.startRun(first, shadow, emitter, now, ids);
    }
    if (DEFINITION_SYMBOLS.has(first.symbol) && first.symbol !== SD.SHAPE) {
      return refusal('not-supported', `EMIT/CREATE/${first.symbol}`);
    }
    if (first.symbol !== SD.SHAPE) {
      return refusal('invalid', 'CREATE', `unexpected child ${first.symbol}`);
    }
    if ((first.children ?? []).length > 0) {
      return this.installShape(first, shadow.shapes);
    }
    return this.createInstance(op, first, shadow, emitter, now, ids);
  }

  // ---- flows ----

  /** `CREATE ( FLOW <def> )` installs a flow; the name is the key. */
  private installFlow(defNode: Tree, flows: Map<string, StoredFlow>): Tree | undefined {
    const r = readFlowDef(defNode);
    if ('error' in r) return refusal('invalid', r.error.what, r.error.message);
    const def = r.def;
    if (def.states.length === 0) {
      return refusal('invalid', 'FLOW', `flow '${def.name}' declares no states`);
    }
    const sym = symbolName(def.name);
    if (flows.has(sym)) {
      return refusal('already-exists', 'CREATE/FLOW', `flow '${def.name}' already installed`);
    }
    // REQUIRES / FROM_ROLE patterns must parse — a bad pattern installed
    // would fail every guard silently
    for (const s of def.states) {
      for (const pat of [s.requires, s.consensus?.fromRole]) {
        if (pat === undefined) continue;
        try {
          parsePattern(this.store.sem, pat);
        } catch (e) {
          return refusal('invalid', 'FLOW/STATE/REQUIRES', (e as Error).message);
        }
      }
    }
    for (const tr of def.transitions) {
      for (const a of tr.actions ?? []) {
        const bad = this.validateAction(a);
        if (bad) return bad;
      }
    }
    flows.set(sym, {
      name: def.name, symbol: sym, def, tree: cloneTree(defNode),
    });
    return undefined;
  }

  /** `CREATE ( RUN ( FLOW "n", INSTANCE <addr> ) )` starts a run on a
   *  instance of one of the flow's input types. Re-creating an existing
   *  (flow, instance) run returns the existing address — an AD4M
   *  FlowInstance.start equivalent. */
  private startRun(
    node: Tree, shadow: Shadow, emitter: string, now: string, ids: string[],
  ): Tree | undefined {
    const flowName = get(node, SD.FLOW);
    const instanceAddr = get(node, S.INSTANCE);
    if (typeof flowName !== 'string') {
      return refusal('invalid', 'CREATE/RUN', 'RUN needs a FLOW name');
    }
    const flow = shadow.flows.get(symbolName(flowName));
    if (flow === undefined) {
      return refusal('not-found', 'CREATE/RUN/FLOW', `unknown flow '${flowName}'`);
    }
    if (typeof instanceAddr !== 'string') {
      return refusal('invalid', 'CREATE/RUN', 'RUN needs an INSTANCE address');
    }
    const rec = shadow.instances.get(instanceAddr);
    if (rec === undefined) {
      return refusal('not-found', 'CREATE/RUN/INSTANCE', `no instance ${instanceAddr}`);
    }
    const shape = shadow.shapes.get(rec.tree.symbol);
    if (shape === undefined || !flow.def.inputTypes.includes(shape.name)) {
      return refusal('invalid', 'CREATE/RUN',
        `instance of '${shape?.name ?? rec.tree.symbol}' is not an input type of '${flow.name}'`);
    }
    const existing = [...shadow.runs.values()]
      .find(r => r.flowSymbol === flow.symbol && r.instance === instanceAddr);
    if (existing !== undefined) {
      ids.push(existing.address);
      return undefined;
    }
    const address = `mem://run-${++this.store.runCounter}`;
    shadow.runs.set(address, {
      address, flowSymbol: flow.symbol, instance: instanceAddr,
      starter: emitter, time: now, seq: ++this.store.seqCounter, proposals: [],
    });
    ids.push(address);
    return undefined;
  }

  /** Clone-on-write inside a batch shadow. */
  private shadowRun(shadow: Shadow, addr: string): StoredRun {
    const run = shadow.runs.get(addr)!;
    const copy: StoredRun = {
      ...run,
      proposals: run.proposals.map(p => ({ ...p, acceptedBy: [...p.acceptedBy] })),
      ...(run.firedActions !== undefined ? { firedActions: [...run.firedActions] } : {}),
    };
    shadow.runs.set(addr, copy);
    return copy;
  }

  /** `PROPOSE ( RUN <addr>, TO_STATE "s", ?RATIONALE "…" )`: the
   *  transition must reach `s` from the CURRENT derived state and `s`'s
   *  REQUIRES must hold on the instance now. An open proposal of the same
   *  author on the same edge is returned again (idempotent). */
  private applyPropose(
    op: Tree, shadow: Shadow, emitter: string, now: string, ids: string[],
  ): Tree | undefined {
    const runAddr = get(op, SD.RUN);
    const toState = get(op, SD.TO_STATE);
    const run = typeof runAddr === 'string' ? shadow.runs.get(runAddr) : undefined;
    if (run === undefined) {
      return refusal('not-found', 'EMIT/PROPOSE', `no-instance: no run ${String(runAddr)}`);
    }
    const flow = shadow.flows.get(run.flowSymbol)!;
    if (typeof toState !== 'string' || flowStateOf(flow.def, toState) === undefined) {
      return refusal('invalid', 'EMIT/PROPOSE/TO_STATE', `no such state '${String(toState)}'`);
    }
    const current = this.foldState(run, flow, shadow.instances).state;
    if (flowTransition(flow.def, current, toState) === undefined) {
      return refusal('not-allowed', 'EMIT/PROPOSE',
        `not-reachable: no transition '${current}' -> '${toState}'`);
    }
    const target = flowStateOf(flow.def, toState)!;
    if (target.requires !== undefined) {
      const rec = shadow.instances.get(run.instance);
      const ok = rec !== undefined && this.patternMatches(target.requires, rec.tree);
      if (!ok) {
        return refusal('not-allowed', 'EMIT/PROPOSE',
          `guard-unmet: REQUIRES of '${toState}' does not match the instance`);
      }
    }
    const run2 = this.shadowRun(shadow, run.address);
    const open = run2.proposals.find(p =>
      p.fromState === current && p.toState === toState && p.proposer === emitter);
    if (open !== undefined) {
      ids.push(open.id);
      return undefined;
    }
    const id = `mem://p-${++this.store.proposalCounter}`;
    const proposal: StoredProposal = {
      id, fromState: current, toState, proposer: emitter, time: now,
      seq: ++this.store.seqCounter, acceptedBy: [],
    };
    const rationale = get(op, SD.RATIONALE);
    if (rationale !== undefined) proposal.rationale = rationale;
    const outputs = child(op, SD.OUTPUTS);
    if (outputs !== undefined) proposal.outputs = cloneTree(outputs);
    run2.proposals.push(proposal);
    ids.push(id);
    return undefined;
  }

  /** `ACCEPT ( PROPOSAL <id> )`: the emitter's statement joins the
   *  proposal's voters (distinct authors). Idempotent per author. */
  private applyAccept(
    op: Tree, shadow: Shadow, emitter: string, now: string, ids: string[],
  ): Tree | undefined {
    const pAddr = get(op, 'PROPOSAL');
    const found = typeof pAddr === 'string' ? this.findProposal(shadow.runs, pAddr) : undefined;
    if (found === undefined) {
      return refusal('not-found', 'EMIT/ACCEPT/PROPOSAL', `no-proposal: no proposal ${String(pAddr)}`);
    }
    const run2 = this.shadowRun(shadow, found.run.address);
    const proposal = run2.proposals.find(p => p.id === found.proposal.id)!;
    if (!proposal.acceptedBy.some(a => a.author === emitter)) {
      proposal.acceptedBy.push({ author: emitter, time: now });
    }
    ids.push(proposal.id);
    return undefined;
  }

  /** `REJECT ( PROPOSAL <id> )`: the proposer withdraws the proposal
   *  entirely; an accepter withdraws their own vote. Anything else is
   *  not yours to reject. */
  private applyReject(
    op: Tree, shadow: Shadow, emitter: string, _now: string, ids: string[],
  ): Tree | undefined {
    const pAddr = get(op, 'PROPOSAL');
    const found = typeof pAddr === 'string' ? this.findProposal(shadow.runs, pAddr) : undefined;
    if (found === undefined) {
      return refusal('not-found', 'EMIT/REJECT/PROPOSAL', `no-proposal: no proposal ${String(pAddr)}`);
    }
    if (found.proposal.proposer === emitter) {
      const run2 = this.shadowRun(shadow, found.run.address);
      run2.proposals = run2.proposals.filter(p => p.id !== found.proposal.id);
      ids.push(found.proposal.id);
      return undefined;
    }
    if (found.proposal.acceptedBy.some(a => a.author === emitter)) {
      const run2 = this.shadowRun(shadow, found.run.address);
      const proposal = run2.proposals.find(p => p.id === found.proposal.id)!;
      proposal.acceptedBy = proposal.acceptedBy.filter(a => a.author !== emitter);
      ids.push(proposal.id);
      return undefined;
    }
    return refusal('not-allowed', 'EMIT/REJECT',
      `not-your-proposal: ${emitter} has no statement on ${found.proposal.id}`);
  }

  private findProposal(
    runs: Map<string, StoredRun>, addr: string,
  ): { run: StoredRun; proposal: StoredProposal } | undefined {
    for (const run of runs.values()) {
      const proposal = run.proposals.find(p => p.id === addr);
      if (proposal !== undefined) return { run, proposal };
    }
    return undefined;
  }

  // ---- transition actions ----

  /** After a committed EMIT, run the ACTIONS of every transition that
   *  newly fired. Keyed on the firing proposal: a write runs once per
   *  proposal, so a retracted-and-restored vote does not write twice.
   *  The draft leaves the statement author open — the proposer signs
   *  (spec/NOTES.md). */
  private applyFlowActions(now: string): void {
    for (const run of this.store.runs.values()) {
      const flow = this.store.flows.get(run.flowSymbol);
      if (flow === undefined) continue;
      const fold = this.foldState(run, flow);
      for (const f of fold.fired) {
        if ((f.transition.actions?.length ?? 0) === 0) continue;
        if (run.firedActions === undefined) run.firedActions = [];
        if (run.firedActions.includes(f.proposal.id)) continue;
        run.firedActions.push(f.proposal.id);
        for (const action of f.transition.actions!) {
          this.runAction(action, run, f.proposal.proposer, now);
        }
      }
    }
  }

  /** One ACTION tree → its wrapped op, run as `author` on the run's
   *  instance (`INSTANCE "this"` resolves to the run). A write that
   *  refuses does not land; the move it hangs on already counted. */
  private runAction(action: Tree, run: StoredRun, author: string, now: string): void {
    const op = actionOpOf(action);
    if (op === undefined) return;
    const shadow: Shadow = {
      instances: this.store.instances, shapes: this.store.shapes,
      flows: this.store.flows, runs: this.store.runs,
    };
    if (op.symbol === S.CREATE) {
      this.applyCreate(cloneTree(op), shadow, author, now, []);
      return;
    }
    const cloned = cloneTree(op);
    const inst = child(cloned, S.INSTANCE);
    if (inst === undefined || inst.value !== 'this') return;
    inst.value = run.instance;
    if (op.symbol === S.UPDATE) this.applyUpdate(cloned, shadow, author, now);
    else if (op.symbol === S.DELETE) this.applyDelete(cloned, shadow.instances);
  }

  /** `ACTION ( <op> )` installs only when the op is an UPDATE or DELETE
   *  on `INSTANCE "this"`, or a CREATE — the forms an action may take
   *  here (the draft's open form; the op shape is EMIT's). */
  private validateAction(a: Tree): Tree | undefined {
    if (a.symbol !== SD.ACTION) {
      return refusal('invalid', 'FLOW/TRANSITION/ACTIONS',
        'an ACTIONS child must be an ACTION tree');
    }
    const op = actionOpOf(a);
    if (op === undefined) {
      return refusal('invalid', 'FLOW/TRANSITION/ACTION',
        'an ACTION wraps exactly one op');
    }
    const what = `FLOW/TRANSITION/ACTION/${op.symbol}`;
    if (op.symbol === S.CREATE) {
      if (op.children?.[0]?.symbol !== SD.SHAPE) {
        return refusal('invalid', what, 'a CREATE action needs a SHAPE child');
      }
      return undefined;
    }
    if (op.symbol === S.UPDATE || op.symbol === S.DELETE) {
      if (get(op, S.INSTANCE) !== 'this') {
        return refusal('invalid', what,
          `an ${op.symbol} action acts on the run's instance: INSTANCE "this"`);
      }
      return undefined;
    }
    return refusal('invalid', 'FLOW/TRANSITION/ACTION',
      `an action is an UPDATE, CREATE or DELETE op, not ${op.symbol}`);
  }

  private installShape(def: Tree, shapes: Map<string, ShapeEntry>): Tree | undefined {
    const name = shapeName(def);
    if (name === undefined) {
      return refusal('invalid', 'SHAPE/NAME', 'SHAPE definition needs a NAME');
    }
    if (shapes.has(symbolName(name))) {
      return refusal('already-exists', 'CREATE/SHAPE', `shape '${name}' already installed`);
    }
    const fields = new Map<string, FieldMeta>();
    const required = new Set<string>();
    for (const c of def.children ?? []) {
      if (c.symbol === SD.NAME || c.symbol === SD.INTERPRETATION_HINT) continue;
      if (c.symbol === SD.CLASS) {
        if (typeof c.value !== 'string') {
          return refusal('invalid', 'SHAPE/CLASS', 'CLASS needs an IRI value');
        }
        continue;
      }
      if (c.symbol === SD.PROPERTY) {
        const n = get(c, SD.NAME);
        const ty = get(c, SD.TYPE);
        if (typeof n !== 'string' || typeof ty !== 'string') {
          return refusal('invalid', 'SHAPE/PROPERTY', 'PROPERTY needs NAME and TYPE');
        }
        if (!FIELD_TYPES.includes(ty)) {
          return refusal('invalid', 'SHAPE/PROPERTY/TYPE', `unknown type '${ty}'`);
        }
        const badRule = readRuleError(c);
        if (badRule !== undefined) {
          return refusal('invalid', 'SHAPE/PROPERTY/READ', badRule);
        }
        const wb = child(c, SD.WRITABLE_BY);
        if (wb !== undefined && typeof wb.value !== 'string') {
          return refusal('invalid', 'SHAPE/PROPERTY/WRITABLE_BY',
            'WRITABLE_BY needs a provenance clause value');
        }
        const sym = symbolName(n);
        const req = child(c, SD.REQUIRED) !== undefined;
        fields.set(sym, { symbol: sym, name: n, kind: 'property', type: ty, required: req, many: false });
        if (req) required.add(sym);
        continue;
      }
      if (c.symbol === SD.RELATION) {
        const n = get(c, SD.NAME);
        const m = get(c, SD.SHAPE);
        if (typeof n !== 'string' || (m !== undefined && typeof m !== 'string')) {
          return refusal('invalid', 'SHAPE/RELATION', 'RELATION needs NAME (SHAPE is optional)');
        }
        const sym = symbolName(n);
        fields.set(sym, {
          symbol: sym, name: n, kind: 'relation', type: 'address',
          required: false, many: child(c, SD.MANY) !== undefined,
        });
        continue;
      }
      return refusal('invalid', `SHAPE/${c.symbol}`, 'unknown SHAPE child');
    }
    shapes.set(symbolName(name), {
      name, symbol: symbolName(name), fields, required, def: cloneTree(def),
    });
    installShapeSymbols(this.store.sem, def);
    return undefined;
  }

  private createInstance(
    op: Tree,
    shapeNode: Tree,
    shadow: Shadow,
    emitter: string,
    now: string,
    ids: string[],
  ): Tree | undefined {
    if (typeof shapeNode.value !== 'string') {
      return refusal('invalid', 'CREATE/SHAPE', 'SHAPE needs a name value');
    }
    const shape = shadow.shapes.get(symbolName(shapeNode.value));
    if (shape === undefined) {
      return refusal('invalid', 'CREATE/SHAPE', `unknown shape '${shapeNode.value}'`);
    }

    const prov: Provenance = { author: emitter, time: now };
    let addr: string | undefined;
    const fields: Tree[] = [];
    for (const c of op.children ?? []) {
      if (c === shapeNode) continue;
      if (c.symbol === S.ID) {
        if (typeof c.value !== 'string') {
          return refusal('invalid', 'CREATE/ID', 'ID needs a string value');
        }
        addr = c.value;
        continue;
      }
      const meta = shape.fields.get(c.symbol);
      if (meta === undefined) {
        return refusal('invalid', `CREATE/${c.symbol}`, `no such field on ${shape.name}`);
      }
      const badType = this.checkFieldType(meta, c);
      if (badType) return badType;
      fields.push({ ...cloneTree(c), provenance: { ...prov } });
    }
    for (const req of shape.required) {
      if (!fields.some(f => f.symbol === req)) {
        return refusal('invalid', `CREATE/${req}`, `missing required field ${req}`);
      }
    }
    addr ??= this.nextAddr();
    if (shadow.instances.has(addr)) {
      return refusal('already-exists', 'CREATE/ID', `duplicate address ${addr}`);
    }
    const instance: Tree = { symbol: shape.symbol, value: addr, children: fields, provenance: prov };
    shadow.instances.set(addr, { address: addr, tree: instance, seq: ++this.store.seqCounter });
    ids.push(addr);
    return undefined;
  }

  private checkFieldType(meta: FieldMeta, node: Tree): Tree | undefined {
    const v = node.value;
    if (v === undefined || v === null) return undefined;
    switch (meta.type) {
      case 'string':
      case 'address':
        if (typeof v !== 'string') return refusal('invalid', `FIELD/${meta.symbol}`, 'string expected');
        break;
      case 'integer':
      case 'float':
        if (typeof v !== 'number') return refusal('invalid', `FIELD/${meta.symbol}`, 'number expected');
        break;
      case 'boolean':
        if (typeof v !== 'boolean') return refusal('invalid', `FIELD/${meta.symbol}`, 'boolean expected');
        break;
    }
    return undefined;
  }

  private applyUpdate(
    op: Tree,
    shadow: Shadow,
    emitter: string,
    now: string,
  ): Tree | undefined {
    const instNode = op.children?.[0];
    if (instNode === undefined || instNode.symbol !== S.INSTANCE || typeof instNode.value !== 'string') {
      return refusal('invalid', 'UPDATE/INSTANCE', 'UPDATE needs an INSTANCE <address> child');
    }
    const stored = shadow.instances.get(instNode.value);
    if (stored === undefined) {
      return refusal('not-found', 'UPDATE/INSTANCE', `no instance ${instNode.value}`);
    }
    const shape = shadow.shapes.get(stored.tree.symbol);
    if (shape === undefined) {
      return refusal('invalid', 'UPDATE/INSTANCE', 'instance has unknown shape');
    }

    let fields = (stored.tree.children ?? []).map(cloneTree);
    const prov: Provenance = { author: emitter, time: now };
    for (const c of (op.children ?? []).slice(1)) {
      if (!([S.SET, S.ADD, S.REMOVE] as string[]).includes(c.symbol)) {
        return refusal('invalid', `UPDATE/${c.symbol}`, 'expected SET, ADD or REMOVE');
      }
      for (const f of c.children ?? []) {
        const meta = shape.fields.get(f.symbol);
        if (meta === undefined) {
          return refusal('invalid', `UPDATE/${f.symbol}`, `no such field on ${shape.name}`);
        }
        if (c.symbol !== S.REMOVE) {
          const badType = this.checkFieldType(meta, f);
          if (badType) return badType;
        }
        if (c.symbol === S.SET) {
          // "single" means one value per author: SET replaces only the
          // emitter's own statements of this field — another author's
          // values coexist (spec 8.17 rule 1)
          fields = fields.filter(
            x => x.symbol !== f.symbol || x.provenance?.author !== emitter);
          fields.push({ ...cloneTree(f), provenance: { ...prov } });
        } else if (c.symbol === S.ADD) {
          fields.push({ ...cloneTree(f), provenance: { ...prov } });
        } else {
          // REMOVE deletes only the emitter's own statements — no peer
          // can delete another's voice (spec 8.17, WRITABLE_BY note)
          fields = fields.filter(
            x => x.provenance?.author !== emitter || !this.fieldMatches(f, x));
        }
      }
    }
    for (const req of shape.required) {
      if (!fields.some(f => f.symbol === req)) {
        return refusal('invalid', `UPDATE/${req}`, `missing required field ${req}`);
      }
    }
    const tree: Tree = { symbol: stored.tree.symbol, value: stored.tree.value, children: fields, provenance: stored.tree.provenance };
    shadow.instances.set(instNode.value, { ...stored, tree });
    return undefined;
  }

  /** A REMOVE spec child matches an instance child by symbol (+ surface and
   *  children when the spec carries them). */
  private fieldMatches(spec: Tree, node: Tree): boolean {
    if (spec.symbol !== node.symbol) return false;
    if (spec.value !== undefined && spec.value !== node.value) return false;
    if (spec.children && spec.children.length > 0) {
      const { provenance: _a, ...want } = spec;
      const { provenance: _b, ...have } = node;
      return treeEqual(want as Tree, have as Tree);
    }
    return true;
  }

  private applyDelete(op: Tree, instances: Map<string, StoredInstance>): Tree | undefined {
    const instNode = op.children?.[0];
    if (instNode === undefined || instNode.symbol !== S.INSTANCE || typeof instNode.value !== 'string') {
      return refusal('invalid', 'DELETE/INSTANCE', 'DELETE needs an INSTANCE <address> child');
    }
    if (!instances.delete(instNode.value)) {
      return refusal('not-found', 'DELETE/INSTANCE', `no instance ${instNode.value}`);
    }
    return undefined;
  }

  // ---- live re-answers ----

  protected reanswer(): void {
    for (const live of this.store.live.values()) {
      const answer = this.runQuery(live.pattern, live.envelope, live.agent);
      if (answer.symbol === S.REFUSAL) continue;
      const h = contentHash(answer);
      if (h === live.lastHash) continue;
      live.lastHash = h;
      const pushed = t(S.MATCHES, undefined, t(S.HANDLE, live.handle), ...(answer.children ?? []));
      for (const l of this.store.listeners.get(live.handle) ?? []) {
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
    if (!this.store.live.delete(handle.value)) {
      return refusal('invalid', 'CANCEL/HANDLE', `no live ask '${handle.value}'`);
    }
    return t(S.RECEIPT, undefined, t(S.HANDLE, handle.value));
  }

  // ---- SIGNAL ----
  //
  // `SIGNAL ( ?SCOPE, TAG "t", ?TO <agent>, PAYLOAD (…tree…) )` — a
  // short-lived push to the other views of this scope; never stored.
  // A view subscribes with `on('signal:<tag>', listener)`; the pushed
  // tree is the PAYLOAD itself stamped `{author: <emitter>, via:
  // <scope address>}` — the spec's level `hosted` (no proof). The
  // sender's own views are not echoed. TO limits delivery to views of
  // that agent. Answer: a bare RECEIPT ("nothing" that still says it
  // went out).

  private onSignal(signal: Tree): Tree {
    const badScope = this.checkScope(signal);
    if (badScope) return badScope;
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
    const received: Tree = {
      ...cloneTree(payloadTree),
      provenance: { author: emitter, time: this.clock(), via: this.address },
    };
    for (const [agent, byTag] of this.store.signalSubs) {
      if (agent === emitter) continue;
      if (to !== undefined && agent !== to) continue;
      for (const l of byTag.get(tag) ?? []) l(cloneTree(received));
    }
    return receipt();
  }

  // ---- RESOLVE ----
  //
  // `RESOLVE ( GET <address> )` → the tree behind it (with the
  // provenance of the PUT that stored it); `RESOLVE ( PUT ( KIND "mem",
  //   VALUE (…tree…) ) )` → `RECEIPT ( ID "mem:<hash>" )`. The in-memory
  // `mem` language is content-addressed (FNV-1a of the canonical tree,
  // like AD4M's `literal:`): putting the same value returns the same
  // address. Other languages are refused `not-supported` — honest caps
  // advertise only `MEM`.

  private onResolve(signal: Tree): Tree {
    for (const c of signal.children ?? []) {
      if (c.symbol !== S.GET && c.symbol !== S.PUT) {
        return refusal('invalid', `RESOLVE/${c.symbol}`, 'expected GET or PUT');
      }
    }
    const getNode = child(signal, S.GET);
    const putNode = child(signal, S.PUT);
    const emitter = signal.provenance?.author ?? this.agent;
    if (getNode !== undefined) {
      const addr = getNode.value;
      if (typeof addr !== 'string') {
        return refusal('invalid', 'RESOLVE/GET', 'GET needs an address value');
      }
      if (!addr.startsWith('mem:')) {
        return refusal('not-supported', `RESOLVE/${addr.split(':')[0]}`,
          'only the mem: language is hosted here');
      }
      const blob = this.store.blobs.get(addr);
      if (blob === undefined) {
        return refusal('not-found', 'RESOLVE/GET', `nothing at ${addr}`);
      }
      return { ...cloneTree(blob.tree), provenance: { ...blob.prov } };
    }
    if (putNode !== undefined) {
      const kind = get(putNode, 'KIND');
      if (kind !== 'mem') {
        return refusal('not-supported', 'RESOLVE/PUT/KIND',
          `language '${String(kind)}' is not hosted here (only 'mem')`);
      }
      const value = child(putNode, S.VALUE);
      const payload = value?.children?.[0]
        ?? (value !== undefined ? { symbol: S.VALUE, value: value.value } : undefined);
      if (payload === undefined) {
        return refusal('invalid', 'RESOLVE/PUT/VALUE', 'PUT needs a VALUE');
      }
      const addr = `mem:${answerHash(payload)}`;
      if (!this.store.blobs.has(addr)) {
        this.store.blobs.set(addr, {
          tree: cloneTree(payload),
          prov: { author: emitter, time: this.clock() },
        });
      }
      return receipt(addr);
    }
    return refusal('invalid', 'RESOLVE', 'RESOLVE takes a GET or a PUT');
  }

  // ---- DESCRIBE ----

  protected onDescribe(signal: Tree): Tree {
    for (const c of signal.children ?? []) {
      if (c.symbol !== S.SCOPE) {
        return refusal('not-supported', `DESCRIBE/${c.symbol}`);
      }
    }
    const badScope = this.checkScope(signal);
    if (badScope) return badScope;

    const symbolTable = t(S.SYMBOL_TABLE, undefined,
      ...[...this.store.shapes.values()].flatMap(m =>
        [m.symbol, ...m.fields.keys()].map(name => t(S.SYMBOL, name))));
    const dna = t(S.SOCIAL_DNA, undefined, symbolTable,
      ...[...this.store.shapes.values()].map(m => cloneTree(m.def)),
      ...[...this.store.flows.values()].map(f => cloneTree(f.tree)));
    const caps = t(S.CAPABILITIES, undefined,
      t(S.PATTERN, undefined,
        ...['SEQUENCE', 'ALTERNATION', 'REPETITION', 'NEGATION', 'ANY', 'WALK',
            'VALUE_SET', 'CAPTURES', 'PROVENANCE', 'CONTAINS', 'RANGES'].map(s => t(s))),
      t(S.ENVELOPE, undefined,
        t(S.ORDER), t(S.LIMIT), t(S.OFFSET), t(S.COUNT),
        t('MULTI_ORDER'), t('PER_CAPTURE')),
      t(S.LIVE), t(S.EXPECT),
      t('FLOW'), t('MULTI_AGENT'), t('COEXISTING_VALUES'),
      t('OPEN_TRANSITIONS'), t('EXECUTED_ACTIONS'),
      t(S.SIGNAL), t(S.RESOLVE, undefined, t('MEM')),
      ...this.capsExtra(),
      t('LEVELS', undefined, t('UNSIGNED')),
      t('ENFORCEMENT', 'none'));
    return t(S.DESCRIPTION, undefined, dna, caps);
  }

  /** Extra capability markers (the home scope adds HOME). */
  protected capsExtra(): Tree[] {
    return [];
  }
}

/** Hash of an answer's content: every child except the HANDLE channel id. */
function contentHash(answer: Tree): string {
  return answerHash({
    ...answer,
    children: (answer.children ?? []).filter(c => c.symbol !== S.HANDLE),
  });
}

/** A PROPERTY's READ child checked against the rule set — the rules are
 *  stored and described, never applied (spec 8.17 leaves the read-through
 *  form open; see spec/NOTES.md). */
function readRuleError(prop: Tree): string | undefined {
  for (const pc of prop.children ?? []) {
    if (pc.symbol !== SD.READ) continue;
    const rule = pc.value;
    if (typeof rule !== 'string' || !READ_RULES.includes(rule)) {
      return `unknown reading rule '${String(rule)}'`;
    }
    if (rule === 'agreement') {
      const n = get(pc, SD.N);
      if (typeof n !== 'number' || n < 1) return 'READ agreement needs N >= 1';
      const role = child(pc, SD.FROM_ROLE);
      if (role !== undefined && typeof role.value !== 'string') {
        return 'READ agreement FROM_ROLE needs a pattern value';
      }
    }
  }
  return undefined;
}
