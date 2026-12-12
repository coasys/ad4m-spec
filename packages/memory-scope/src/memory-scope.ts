/**
 * MemoryScope — a reference Scope kept in memory, for one agent id.
 *
 * Runs ASK (pattern via ceptr-js + top-level `~` `<` `>` value tests as
 * post-filters, envelope order/limit/offset/count, per-capture FOR,
 * LIVE re-answers), EMIT (model installs, CREATE/UPDATE/DELETE records,
 * BATCH all-or-nothing, EXPECT), DESCRIBE and CANCEL. Everything else
 * the spec names — `#` counts, nested value tests, flows, SIGNAL,
 * RESOLVE — is refused `not-supported` with WHAT, never dropped silently.
 *
 * Single-agent rule: a signal whose provenance names an author other than
 * the scope's agent is refused `not-allowed` — the scope only hosts
 * statements said by its own agent.
 */

import {
  type Tree, type TreeValue, type Scope, type Provenance,
  t, child, get, cloneTree, treeEqual, answerHash,
  S, refusal, receipt, matchNode,
  SD, symbolName, modelName, FIELD_TYPES,
} from '@ad4m-spec/core';
import {
  createBindingTable, installModelSymbols, toSem,
  scanUnsupported, captureNames, parsePattern, matchTree,
  splitValueTests, valueTest, type ValueTest,
} from '@ad4m-spec/ceptr-binding';

export interface MemoryScopeOptions {
  /** Agent id this scope belongs to (ctx.self for `by:$self`). */
  agent: string;
  /** The scope's own address — SCOPE children are checked against it. */
  address?: string;
  /** Injectable clock -> ISO 8601 time (tests drive it). */
  clock?: () => string;
  /** Optional role lookup for `by:@ROLE` clauses; absent = roles never hold. */
  hasRole?: (author: string, role: string) => boolean;
}

interface FieldMeta {
  symbol: string;
  name: string;
  kind: 'property' | 'relation';
  type?: string;
  required: boolean;
  many: boolean;
}

interface ModelEntry {
  name: string;
  symbol: string;
  fields: Map<string, FieldMeta>;
  required: Set<string>;
  def: Tree;
}

interface StoredRecord {
  address: string;
  tree: Tree;
  seq: number;
}

interface LiveAsk {
  handle: string;
  pattern: string;
  envelope?: Tree;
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

const KNOWN_UNIMPLEMENTED_OPS = new Set([
  'PROPOSE', 'ACCEPT', 'REJECT', 'JOIN', 'LEAVE', 'PUBLISH',
]);
const DEFINITION_SYMBOLS = new Set([
  SD.MODEL, SD.FLOW, SD.VIEW, SD.SOCIAL_DNA, 'SPACE',
]);

export function createMemoryScope(opts: MemoryScopeOptions): Scope {
  return new MemoryScope(opts);
}

class MemoryScope implements Scope {
  private readonly agent: string;
  private readonly address: string;
  private readonly clock: () => string;
  private readonly hasRole?: (author: string, role: string) => boolean;

  private sem = createBindingTable();
  private models = new Map<string, ModelEntry>();
  private records = new Map<string, StoredRecord>();
  private live = new Map<string, LiveAsk>();
  private listeners = new Map<string, Set<(answer: Tree) => void>>();
  private recordCounter = 0;
  private handleCounter = 0;
  private seqCounter = 0;

  constructor(opts: MemoryScopeOptions) {
    this.agent = opts.agent;
    this.address = opts.address ?? 'mem://scope';
    this.clock = opts.clock ?? (() => new Date().toISOString());
    this.hasRole = opts.hasRole;
  }

  on(handle: string, listener: (answer: Tree) => void): () => void {
    let set = this.listeners.get(handle);
    if (!set) {
      set = new Set();
      this.listeners.set(handle, set);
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
      case S.SIGNAL: return refusal('not-supported', 'SIGNAL');
      case S.RESOLVE: return refusal('not-supported', 'RESOLVE');
      default:
        return refusal('invalid', 'SIGNAL', `unknown signal ${signal.symbol}`);
    }
  }

  private checkScope(tree: Tree): Tree | undefined {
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

    const answer = this.runQuery(patternNode.value, env);
    if (answer.symbol === S.REFUSAL) return answer;

    const kids = answer.children ?? [];
    if (live) {
      const handle = `live-${++this.handleCounter}`;
      const contentHash = answerHash({ ...answer, children: kids });
      this.live.set(handle, {
        handle, pattern: patternNode.value, envelope: env, lastHash: contentHash,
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
   * children group first (ceptr-js cannot parse them); a record then
   * matches when the stripped semtrex matches AND every extracted test
   * holds on one of its children. Nested value tests stay in the text —
   * `scanUnsupported` refuses them honestly.
   */
  private runQuery(pattern: string, env: Tree | undefined): Tree {
    const { pattern: stripped, tests } = splitValueTests(pattern);
    const unsup = scanUnsupported(stripped);
    if (unsup !== null) {
      return refusal('not-supported', `PATTERN/${unsup}`, `pattern feature '${unsup}' not run here`);
    }

    let stx;
    try {
      stx = parsePattern(this.sem, stripped);
    } catch (e) {
      return refusal('invalid', 'PATTERN', (e as Error).message);
    }

    const parsedEnv = this.parseEnvelope(env, captureNames(stripped));
    if ('symbol' in parsedEnv) return parsedEnv; // REFUSAL

    const ctx = { self: this.agent, hasRole: this.hasRole };
    const matched: { rec: StoredRecord; captures: Tree[]; capByName: Map<string, Tree> }[] = [];
    for (const rec of this.records.values()) {
      const caps = matchTree(this.sem, stx, toSem(rec.tree, this.sem), ctx);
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
      kids.push(matchNode(m.rec.address, this.modelNameOf(m.rec), m.captures));
    }
    return t(S.MATCHES, undefined, ...kids);
  }

  /** Every extracted `F<op>v` test holds when some child of the record
   *  has that symbol and a value passing the test. */
  private testsHold(rec: StoredRecord, tests: ValueTest[]): boolean {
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

  private modelNameOf(rec: StoredRecord): string {
    const entry = this.models.get(rec.tree.symbol);
    return entry?.name ?? rec.tree.symbol;
  }

  private createdAt(rec: StoredRecord): string | undefined {
    return rec.tree.provenance?.time;
  }

  private updatedAt(rec: StoredRecord): string | undefined {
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
    const records2 = new Map(this.records);
    const models2 = new Map(this.models);
    let counter = this.recordCounter;
    const ids: string[] = [];
    for (const op of ops) {
      const r = this.applyOp(op, records2, models2, emitter, now, () => `mem://${++counter}`, ids);
      if (r) return r;
    }
    this.records = records2;
    this.models = models2;
    this.recordCounter = counter;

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
      const answer = this.runQuery(patternNode.value, undefined);
      if (answer.symbol === S.REFUSAL) return answer;
      actual = contentHash(answer);
    } else if (handleNode !== undefined && typeof handleNode.value === 'string') {
      const live = this.live.get(handleNode.value);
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

  private applyOp(
    op: Tree,
    records: Map<string, StoredRecord>,
    models: Map<string, ModelEntry>,
    emitter: string,
    now: string,
    nextAddr: () => string,
    ids: string[],
  ): Tree | undefined {
    switch (op.symbol) {
      case S.CREATE: return this.applyCreate(op, records, models, emitter, now, nextAddr, ids);
      case S.UPDATE: return this.applyUpdate(op, records, models, emitter, now);
      case S.DELETE: return this.applyDelete(op, records);
      default:
        if (KNOWN_UNIMPLEMENTED_OPS.has(op.symbol)) {
          return refusal('not-supported', `EMIT/${op.symbol}`);
        }
        return refusal('invalid', `EMIT/${op.symbol}`, 'unknown EMIT op');
    }
  }

  private applyCreate(
    op: Tree,
    records: Map<string, StoredRecord>,
    models: Map<string, ModelEntry>,
    emitter: string,
    now: string,
    nextAddr: () => string,
    ids: string[],
  ): Tree | undefined {
    const first = op.children?.[0];
    if (first === undefined) {
      return refusal('invalid', 'CREATE', 'CREATE needs a MODEL child');
    }
    if (DEFINITION_SYMBOLS.has(first.symbol) && first.symbol !== SD.MODEL) {
      return refusal('not-supported', `EMIT/CREATE/${first.symbol}`);
    }
    if (first.symbol !== SD.MODEL) {
      return refusal('invalid', 'CREATE', `unexpected child ${first.symbol}`);
    }
    if ((first.children ?? []).length > 0) {
      return this.installModel(first, models);
    }
    return this.createRecord(op, first, records, models, emitter, now, nextAddr, ids);
  }

  private installModel(def: Tree, models: Map<string, ModelEntry>): Tree | undefined {
    const name = modelName(def);
    if (name === undefined) {
      return refusal('invalid', 'MODEL/NAME', 'MODEL definition needs a NAME');
    }
    if (models.has(symbolName(name))) {
      return refusal('already-exists', 'CREATE/MODEL', `model '${name}' already installed`);
    }
    const fields = new Map<string, FieldMeta>();
    const required = new Set<string>();
    for (const c of def.children ?? []) {
      if (c.symbol === SD.NAME || c.symbol === SD.INTERPRETATION_HINT) continue;
      if (c.symbol === SD.PROPERTY) {
        const n = get(c, SD.NAME);
        const ty = get(c, SD.TYPE);
        if (typeof n !== 'string' || typeof ty !== 'string') {
          return refusal('invalid', 'MODEL/PROPERTY', 'PROPERTY needs NAME and TYPE');
        }
        if (!FIELD_TYPES.includes(ty)) {
          return refusal('invalid', 'MODEL/PROPERTY/TYPE', `unknown type '${ty}'`);
        }
        const sym = symbolName(n);
        const req = child(c, SD.REQUIRED) !== undefined;
        fields.set(sym, { symbol: sym, name: n, kind: 'property', type: ty, required: req, many: false });
        if (req) required.add(sym);
        continue;
      }
      if (c.symbol === SD.RELATION) {
        const n = get(c, SD.NAME);
        const m = get(c, SD.MODEL);
        if (typeof n !== 'string' || typeof m !== 'string') {
          return refusal('invalid', 'MODEL/RELATION', 'RELATION needs NAME and MODEL');
        }
        const sym = symbolName(n);
        fields.set(sym, {
          symbol: sym, name: n, kind: 'relation', type: 'address',
          required: false, many: child(c, SD.MANY) !== undefined,
        });
        continue;
      }
      return refusal('invalid', `MODEL/${c.symbol}`, 'unknown MODEL child');
    }
    models.set(symbolName(name), {
      name, symbol: symbolName(name), fields, required, def: cloneTree(def),
    });
    installModelSymbols(this.sem, def);
    return undefined;
  }

  private createRecord(
    op: Tree,
    modelNode: Tree,
    records: Map<string, StoredRecord>,
    models: Map<string, ModelEntry>,
    emitter: string,
    now: string,
    nextAddr: () => string,
    ids: string[],
  ): Tree | undefined {
    if (typeof modelNode.value !== 'string') {
      return refusal('invalid', 'CREATE/MODEL', 'MODEL needs a name value');
    }
    const model = models.get(symbolName(modelNode.value));
    if (model === undefined) {
      return refusal('invalid', 'CREATE/MODEL', `unknown model '${modelNode.value}'`);
    }

    const prov: Provenance = { author: emitter, time: now };
    let addr: string | undefined;
    const fields: Tree[] = [];
    for (const c of op.children ?? []) {
      if (c === modelNode) continue;
      if (c.symbol === S.ID) {
        if (typeof c.value !== 'string') {
          return refusal('invalid', 'CREATE/ID', 'ID needs a string value');
        }
        addr = c.value;
        continue;
      }
      const meta = model.fields.get(c.symbol);
      if (meta === undefined) {
        return refusal('invalid', `CREATE/${c.symbol}`, `no such field on ${model.name}`);
      }
      const badType = this.checkFieldType(meta, c);
      if (badType) return badType;
      fields.push({ ...cloneTree(c), provenance: { ...prov } });
    }
    for (const req of model.required) {
      if (!fields.some(f => f.symbol === req)) {
        return refusal('invalid', `CREATE/${req}`, `missing required field ${req}`);
      }
    }
    addr ??= nextAddr();
    if (records.has(addr)) {
      return refusal('already-exists', 'CREATE/ID', `duplicate address ${addr}`);
    }
    const record: Tree = { symbol: model.symbol, children: fields, provenance: prov };
    records.set(addr, { address: addr, tree: record, seq: ++this.seqCounter });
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
    records: Map<string, StoredRecord>,
    models: Map<string, ModelEntry>,
    emitter: string,
    now: string,
  ): Tree | undefined {
    const recNode = op.children?.[0];
    if (recNode === undefined || recNode.symbol !== S.RECORD || typeof recNode.value !== 'string') {
      return refusal('invalid', 'UPDATE/RECORD', 'UPDATE needs a RECORD <address> child');
    }
    const stored = records.get(recNode.value);
    if (stored === undefined) {
      return refusal('not-found', 'UPDATE/RECORD', `no record ${recNode.value}`);
    }
    const model = models.get(stored.tree.symbol);
    if (model === undefined) {
      return refusal('invalid', 'UPDATE/RECORD', 'record has unknown model');
    }

    let fields = (stored.tree.children ?? []).map(cloneTree);
    const prov: Provenance = { author: emitter, time: now };
    for (const c of (op.children ?? []).slice(1)) {
      if (!([S.SET, S.ADD, S.REMOVE] as string[]).includes(c.symbol)) {
        return refusal('invalid', `UPDATE/${c.symbol}`, 'expected SET, ADD or REMOVE');
      }
      for (const f of c.children ?? []) {
        const meta = model.fields.get(f.symbol);
        if (meta === undefined) {
          return refusal('invalid', `UPDATE/${f.symbol}`, `no such field on ${model.name}`);
        }
        if (c.symbol !== S.REMOVE) {
          const badType = this.checkFieldType(meta, f);
          if (badType) return badType;
        }
        if (c.symbol === S.SET) {
          fields = fields.filter(x => x.symbol !== f.symbol);
          fields.push({ ...cloneTree(f), provenance: { ...prov } });
        } else if (c.symbol === S.ADD) {
          fields.push({ ...cloneTree(f), provenance: { ...prov } });
        } else {
          fields = fields.filter(x => !this.fieldMatches(f, x));
        }
      }
    }
    for (const req of model.required) {
      if (!fields.some(f => f.symbol === req)) {
        return refusal('invalid', `UPDATE/${req}`, `missing required field ${req}`);
      }
    }
    const tree: Tree = { symbol: stored.tree.symbol, children: fields, provenance: stored.tree.provenance };
    records.set(recNode.value, { ...stored, tree });
    return undefined;
  }

  /** A REMOVE spec child matches a record child by symbol (+ surface and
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

  private applyDelete(op: Tree, records: Map<string, StoredRecord>): Tree | undefined {
    const recNode = op.children?.[0];
    if (recNode === undefined || recNode.symbol !== S.RECORD || typeof recNode.value !== 'string') {
      return refusal('invalid', 'DELETE/RECORD', 'DELETE needs a RECORD <address> child');
    }
    if (!records.delete(recNode.value)) {
      return refusal('not-found', 'DELETE/RECORD', `no record ${recNode.value}`);
    }
    return undefined;
  }

  // ---- live re-answers ----

  private reanswer(): void {
    for (const live of this.live.values()) {
      const answer = this.runQuery(live.pattern, live.envelope);
      if (answer.symbol === S.REFUSAL) continue;
      const h = contentHash(answer);
      if (h === live.lastHash) continue;
      live.lastHash = h;
      const pushed = t(S.MATCHES, undefined, t(S.HANDLE, live.handle), ...(answer.children ?? []));
      for (const l of this.listeners.get(live.handle) ?? []) {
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
    if (!this.live.delete(handle.value)) {
      return refusal('invalid', 'CANCEL/HANDLE', `no live ask '${handle.value}'`);
    }
    return t(S.RECEIPT, undefined, t(S.HANDLE, handle.value));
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

    const symbolTable = t(S.SYMBOL_TABLE, undefined,
      ...[...this.models.values()].flatMap(m =>
        [m.symbol, ...m.fields.keys()].map(name => t(S.SYMBOL, name))));
    const dna = t(S.SOCIAL_DNA, undefined, symbolTable,
      ...[...this.models.values()].map(m => cloneTree(m.def)));
    const caps = t(S.CAPABILITIES, undefined,
      t(S.PATTERN, undefined,
        ...['SEQUENCE', 'ALTERNATION', 'REPETITION', 'NEGATION', 'ANY', 'WALK',
            'VALUE_SET', 'CAPTURES', 'PROVENANCE', 'CONTAINS', 'RANGES'].map(s => t(s))),
      t(S.ENVELOPE, undefined,
        t(S.ORDER), t(S.LIMIT), t(S.OFFSET), t(S.COUNT),
        t('MULTI_ORDER'), t('PER_CAPTURE')),
      t(S.LIVE), t(S.EXPECT),
      t('LEVELS', undefined, t('UNSIGNED')),
      t('ENFORCEMENT', 'none'));
    return t(S.DESCRIPTION, undefined, dna, caps);
  }
}

/** Hash of an answer's content: every child except the HANDLE channel id. */
function contentHash(answer: Tree): string {
  return answerHash({
    ...answer,
    children: (answer.children ?? []).filter(c => c.symbol !== S.HANDLE),
  });
}
