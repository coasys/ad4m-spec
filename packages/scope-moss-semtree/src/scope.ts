/**
 * scope.ts — a spec Scope whose only store and transport is Moss's
 * semtree bus (`weave.semTrees`, branch `semtree` @ 9bfea31).
 *
 *   DESCRIBE / CREATE SHAPE -> registerDefinitions (symbols = spec
 *                              symbolName(NAME); IRIs cannot be symbols,
 *                              see MOSS-ADAPTER.md M3) + subscribeByPattern
 *                              ("/TASK") so the pool replays into a fold
 *   EMIT CREATE/UPDATE/DELETE-> publishTree(record tree, topic = scope)
 *                              one full record per version; DELETE = a
 *                              tombstone version (Moss has no retraction)
 *   ASK (annotated Semtrex)  -> semtrexToQuery -> askToModelQuery (the
 *                              SAME code the AD4M adapter uses) -> mq-eval
 *                              over the fold -> resultToMatches
 *   ASK PATTERN (vector form)-> same path, answered as MATCH/INSTANCE
 *   LIVE                     -> re-evaluate on every onSemTreeData push
 *
 * Trees published by OTHER Moss tools (e.g. Eric's /POST(TITLE,CONTENT))
 * are folded in too, so a spec ASK reaches them once their shape is
 * DESCRIBEd here. They get id `moss:<applet>/<n>` and author
 * `moss:applet:<id>` — level unsigned: Moss trees carry no author.
 */
import {
  type Tree, type TreeValue, type Scope,
  t, child, children, get, refusal, receipt, S, SD, symbolName, cloneTree,
} from '@ad4m-spec/core';
import { ShapeCatalog, type ShapeEntry, semtrexToQuery, askToModelQuery, resultToMatches, AQ } from "@ad4m-spec/adapter-ad4m";
import type { SemNodeJSON } from 'ceptr-js';
import type { SemTreeServices, SemTreeDataEvent, SemTableDefsJSON } from './weave-api.js';
import { evalModelQuery, type Rec, type EvalCtx } from './mq-eval.js';

const R = { ID: 'REC_ID', AUTHOR: 'REC_AUTHOR', TIME: 'REC_TIME', VERSION: 'REC_VERSION', DELETED: 'REC_DELETED' };
const STRUCT: Record<string, string> = { string: 'CSTRING', integer: 'INTEGER', float: 'FLOAT', boolean: 'BIT', address: 'CSTRING' };

export interface MossScopeOptions {
  services: SemTreeServices;
  appletId: string;
  agent: string;
  /** topic = the scope address (Moss topics are free strings) */
  topic?: string;
  clock?: () => string;
}

interface Live { handle: string; ask: Tree; last: string }

/** A declared operation (spec MOSS-CAN.md): an action a tool offers on its records.
 *  `OPERATION( NAME, ON <shape>, ?REQUIRES <annotated Semtrex over the record>,
 *              ?BY "anyone"|"author"|<did>…, ACTION( <UPDATE/DELETE op, INSTANCE implied> ) )` */
export interface OpDef { name: string; on: string; requires?: string; by: string[]; action: Tree; owner: string; def: Tree }
const M = { OP: 'SPEC_OPERATION', INV: 'SPEC_INVOCATION', DEF: 'SPEC_DEF', NAME: 'SPEC_NAME', INST: 'SPEC_INSTANCE', BY: 'SPEC_BY', IID: 'SPEC_IID' };

export class MossSemtreeScope implements Scope {
  readonly catalog = new ShapeCatalog();
  readonly pool = new Map<string, Rec>();
  private live = new Map<string, Live>();
  private listeners = new Map<string, Set<(a: Tree) => void>>();
  private localIds = new Map<string, number>();
  private n = 0;
  private foreignN = 0;
  private foreignIds = new Map<string, string>();
  private clock: () => string;
  /** trees dropped while folding, with the reason (reported, not hidden) */
  readonly dropped: { source: string; why: string }[] = [];
  /** operations declared on the bus by any tool, keyed `SHAPE/name` */
  readonly ops = new Map<string, OpDef>();
  /** invocations this scope (as owner) applied or refused */
  readonly invocations: { id: string; name: string; instance: string; by: string; outcome: string }[] = [];
  private seenInv = new Set<string>();
  private meta?: Promise<void>;
  /** operations seen before this scope DESCRIBEd their shape; read once it does */
  private pendingOps: { def: Tree; owner: string }[] = [];

  constructor(private o: MossScopeOptions) {
    let tick = 0;
    this.clock = o.clock ?? (() => new Date(Date.UTC(2026, 11, 15, 0, 0, tick++)).toISOString());
    o.services.onSemTreeData(e => this.ingest(e));
  }

  on(handle: string, l: (a: Tree) => void): () => void {
    const s = this.listeners.get(handle) ?? new Set();
    s.add(l); this.listeners.set(handle, s);
    return () => s.delete(l);
  }

  async send(sig: Tree): Promise<Tree> {
    await this.ensureMeta();
    switch (sig.symbol) {
      case S.DESCRIBE: return this.describe();
      case S.EMIT: return this.emit(sig);
      case S.ASK: return this.ask(sig);
      case S.CANCEL: {
        const h = get(sig, S.HANDLE);
        return this.live.delete(String(h)) ? t(S.RECEIPT, undefined, t(S.HANDLE, String(h))) : refusal('invalid', 'CANCEL/HANDLE');
      }
      default: return refusal('not-supported', sig.symbol, `Moss semtree bus has no ${sig.symbol}`);
    }
  }

  // ---------------- DESCRIBE ----------------
  private describe(): Tree {
    const shapes = [...this.catalog.shapes.values()];
    const table = t(S.SYMBOL_TABLE, undefined, ...shapes.flatMap(s => [s.symbol, ...s.fields.keys()].map(x => t(S.SYMBOL, x))));
    return t(S.DESCRIPTION, undefined,
      t(S.SOCIAL_DNA, undefined, table, ...shapes.map(s => cloneTree(s.def!)), ...[...this.ops.values()].map(o => cloneTree(o.def))),
      t(S.CAPABILITIES, undefined,
        t(S.PATTERN, undefined, ...['SEQUENCE', 'ALTERNATION', 'CAPTURES', 'VALUE_SET', 'RANGES', 'CONTAINS', 'ANNOTATED'].map(x => t(x))),
        t(S.ENVELOPE, undefined, t(S.ORDER), t(S.LIMIT), t(S.OFFSET), t(S.COUNT)),
        t(S.LIVE), t('CAN'), t('OPERATIONS'),
        t('LEVELS', undefined, t('UNSIGNED')),
        t('ENFORCEMENT', 'none')));
  }

  // ---------------- EMIT ----------------
  private async emit(sig: Tree): Promise<Tree> {
    // Moss trees carry no author: the only author we can stand behind is our own agent
    if (sig.provenance && sig.provenance.author !== this.o.agent) return refusal('not-allowed', 'AUTHOR', 'emits as this agent only');
    const ops = (sig.children ?? []).flatMap(c => c.symbol === S.BATCH ? c.children ?? [] : [c]);
    const plan: { tree?: SemNodeJSON; shape?: ShapeEntry; id?: string }[] = [];
    const ids: string[] = [];
    const staged = new Map<string, Rec>();
    const now = this.clock();
    const cur = (id: string) => staged.get(id) ?? this.pool.get(id);
    if (ops.length === 1 && ops[0].symbol === S.CREATE && child(ops[0], 'OPERATION')) return this.declareOperation(child(ops[0], 'OPERATION')!);
    if (ops.length === 1 && ops[0].symbol === 'INVOKE') return this.invoke(ops[0]);
    for (const op of ops) {
      if (op.symbol === S.CREATE && child(op, SD.SHAPE)?.children) {
        const def = child(op, SD.SHAPE)!;
        if (this.catalog.shapes.has(symbolName(String(get(def, SD.NAME))))) return refusal('already-exists', 'CREATE/SHAPE');
        const bad = this.catalog.addDef(def);
        if (bad) return bad;
        plan.push({ shape: this.catalog.shapes.get(symbolName(String(get(def, SD.NAME))))! });
        continue;
      }
      if (op.symbol === S.CREATE) {
        const shape = this.catalog.shapes.get(symbolName(String(get(op, SD.SHAPE))));
        if (!shape) return refusal('invalid', 'CREATE/SHAPE', 'unknown shape');
        const fields = new Map<string, { values: TreeValue[]; author: string; time: string }>();
        const want = get(op, S.ID);
        if (want !== undefined && (this.pool.has(String(want)) || staged.has(String(want)))) return refusal('already-exists', 'CREATE/ID');
        for (const c of op.children ?? []) {
          if (c.symbol === SD.SHAPE || c.symbol === S.ID) continue;
          const f = shape.fields.get(c.symbol);
          if (!f) return refusal('invalid', `CREATE/${c.symbol}`, 'not a field of the shape');
          const fv = fields.get(f.name) ?? { values: [], author: this.o.agent, time: now };
          fv.values.push(c.value ?? null); fields.set(f.name, fv);
        }
        for (const req of shape.required) {
          if (!fields.has(shape.fields.get(req)!.name)) return refusal('invalid', `CREATE/${req}`, 'required field missing');
        }
        const id = want !== undefined ? String(want) : `moss:${this.o.appletId}/${++this.n}`;
        const rec: Rec = { id, shape: shape.symbol, author: this.o.agent, created: now, version: 1, fields, source: this.o.appletId };
        staged.set(id, rec); ids.push(id); plan.push({ id });
        continue;
      }
      if (op.symbol === S.UPDATE || op.symbol === S.DELETE) {
        const id = String(get(op, S.INSTANCE));
        const old = cur(id);
        if (!old) return refusal('not-found', `${op.symbol}/INSTANCE`, 'unknown instance');
        if (old.source !== this.o.appletId) return refusal('not-allowed', `${op.symbol}/INSTANCE`, 'record belongs to another Moss tool');
        const shape = this.catalog.shapes.get(old.shape)!;
        const fields = new Map([...old.fields].map(([k, v]) => [k, { ...v, values: [...v.values] }]));
        const rec: Rec = { ...old, fields, version: old.version + 1 };
        if (op.symbol === S.DELETE) { (rec as any).deleted = true; staged.set(id, rec); plan.push({ id }); continue; }
        for (const part of op.children ?? []) {
          if (part.symbol === S.INSTANCE) continue;
          for (const c of part.children ?? []) {
            const f = shape.fields.get(c.symbol);
            if (!f) return refusal('invalid', `UPDATE/${c.symbol}`);
            const fv = fields.get(f.name) ?? { values: [], author: this.o.agent, time: now };
            if (part.symbol === S.SET) fv.values = [c.value ?? null];
            else if (part.symbol === S.ADD) fv.values.push(c.value ?? null);
            else if (part.symbol === S.REMOVE) fv.values = c.value === undefined ? [] : fv.values.filter(v => v !== c.value);
            else return refusal('not-supported', `UPDATE/${part.symbol}`);
            fv.author = this.o.agent; fv.time = now;
            if (fv.values.length) fields.set(f.name, fv); else fields.delete(f.name);
          }
        }
        staged.set(id, rec); plan.push({ id });
        continue;
      }
      if (op.symbol === S.EXPECT) return refusal('not-supported', 'EMIT/EXPECT', 'no compare-and-set on the Moss bus');
      return refusal('not-supported', `EMIT/${op.symbol}`, 'Moss semtree bus: no flows, no runs');
    }
    // all validated: now publish (Moss publishes one tree per call, no batch)
    for (const p of plan) {
      if (p.shape) await this.installShape(p.shape);
      else {
        const r = staged.get(p.id!)!;
        await this.o.services.publishTree(this.encode(r), this.o.topic);
      }
    }
    return receipt(...ids);
  }

  private async installShape(s: ShapeEntry): Promise<void> {
    const defs: SemTableDefsJSON = {
      structures: [],
      symbols: [
        { label: s.symbol, structureLabel: 'TREE' },
        ...Object.values(R).map(l => ({ label: l, structureLabel: l === R.VERSION ? 'INTEGER' : 'CSTRING' })),
        ...[...s.fields.values()].map(f => ({ label: f.symbol, structureLabel: STRUCT[f.type ?? 'string'] ?? 'CSTRING' })),
      ],
    };
    await this.o.services.registerDefinitions(defs);
    await this.o.services.subscribeByPattern(`/${s.symbol}`, this.o.topic);
    const waiting = this.pendingOps; this.pendingOps = [];
    for (const w of waiting) {
      const op = this.readOp(w.def, w.owner);
      if ('symbol' in op) this.pendingOps.push(w); else this.ops.set(`${op.on}/${op.name}`, op);
    }
  }

  /** Build the tree JSON the way a Moss tool does: ids from its OWN table. */
  private sid(label: string) {
    let id = this.localIds.get(label);
    if (id === undefined) { id = this.localIds.size + 1; this.localIds.set(label, id); }
    return { context: 1, semtype: 2, id };
  }
  private leaf(label: string, v?: TreeValue): SemNodeJSON {
    const j: SemNodeJSON = { symbol: this.sid(label) as any, label };
    if (v !== undefined && v !== null) j.surface = v as any;
    return j;
  }
  encode(r: Rec): SemNodeJSON {
    const shape = this.catalog.shapes.get(r.shape)!;
    const kids: SemNodeJSON[] = [
      this.leaf(R.ID, r.id), this.leaf(R.AUTHOR, r.author), this.leaf(R.TIME, r.created), this.leaf(R.VERSION, r.version),
    ];
    if ((r as any).deleted) kids.push(this.leaf(R.DELETED));
    for (const f of shape.fields.values()) for (const v of r.fields.get(f.name)?.values ?? []) kids.push(this.leaf(f.symbol, v));
    return { ...this.leaf(r.shape), children: kids };
  }

  // ---------------- operations / CAN ----------------
  /** Spec meta symbols on the bus: operations and invocations travel as trees too. */
  private ensureMeta(): Promise<void> {
    return this.meta ??= (async () => {
      await this.o.services.registerDefinitions({ structures: [], symbols: [
        { label: M.OP, structureLabel: 'TREE' }, { label: M.INV, structureLabel: 'TREE' },
        ...[M.DEF, M.NAME, M.INST, M.BY, M.IID].map(l => ({ label: l, structureLabel: 'CSTRING' })),
      ] });
      await this.o.services.subscribeByPattern(`/${M.OP}`, this.o.topic);
      await this.o.services.subscribeByPattern(`/${M.INV}`, this.o.topic);
    })();
  }

  private readOp(def: Tree, owner: string): OpDef | Tree {
    for (const c of def.children ?? []) {
      if (!([SD.NAME, 'ON', SD.REQUIRES, 'BY', SD.ACTION] as string[]).includes(c.symbol)) {
        return refusal('invalid', `OPERATION/${c.symbol}`, 'not a field of the OPERATION form');
      }
    }
    const name = get(def, SD.NAME), on = get(def, 'ON');
    if (typeof name !== 'string' || typeof on !== 'string') return refusal('invalid', 'OPERATION', 'needs NAME and ON');
    const shape = this.catalog.shapes.get(symbolName(on));
    if (!shape) return refusal('invalid', 'OPERATION/ON', `unknown shape '${on}'`);
    const action = child(def, SD.ACTION)?.children?.[0];
    if (!action || (action.symbol !== S.UPDATE && action.symbol !== S.DELETE)) return refusal('invalid', 'OPERATION/ACTION', 'ACTION wraps one UPDATE or DELETE');
    const req = get(def, SD.REQUIRES);
    if (req !== undefined && typeof req !== 'string') return refusal('invalid', 'OPERATION/REQUIRES', 'a Semtrex string');
    if (typeof req === 'string') { const ir = semtrexToQuery(req.replace(/\$self/g, '"x"')); if (!ir.ok) return ir.refusal; }
    // a BY is a string ('author'/'anyone'/a did); a child like
    // FROM_ROLE has no role judgment here — refuse it rather than
    // flatten it into a string nobody ever satisfies
    for (const b of children(def, 'BY')) {
      if ((b.children ?? []).length > 0 || typeof b.value !== 'string') {
        return refusal('not-supported', 'OPERATION/BY',
          'a role BY (FROM_ROLE) is not supported on this scope');
      }
    }
    const by = children(def, 'BY').map(b => String(b.value));
    return { name, on: shape.symbol, ...(req ? { requires: req } : {}), by: by.length ? by : ['anyone'], action, owner, def };
  }

  /** `EMIT( CREATE( OPERATION … ) )`: the declaring tool owns the records it acts on; the
   *  definition is published on the bus so every scope on the topic can answer CAN for it. */
  private async declareOperation(def: Tree): Promise<Tree> {
    const op = this.readOp(def, this.o.appletId);
    if ('symbol' in op) return op;
    await this.o.services.publishTree(this.metaTree(M.OP, [[M.NAME, op.name], [M.DEF, JSON.stringify(def)]]), this.o.topic);
    return receipt(`op:${op.on}/${op.name}`);
  }

  private metaTree(root: string, kids: [string, string][]): SemNodeJSON {
    return { ...this.leaf(root), children: kids.map(([l, v]) => this.leaf(l, v)) };
  }

  /** The guard, judged for `agent` on `rec`: undefined = allowed, else the reason. */
  judge(op: OpDef, rec: Rec, agent: string): string | undefined {
    if (!op.by.includes('anyone')) {
      const ok = op.by.some(b => b === agent || (b === 'author' && rec.author === agent));
      if (!ok) return `not-allowed: '${op.name}' is for ${op.by.join(', ')}`;
    }
    if (op.requires) {
      const ir = semtrexToQuery(op.requires.replace(/\$self/g, JSON.stringify(agent)));
      if (!ir.ok) return 'guard-invalid';
      // the guard's floor is signed (FINDINGS B1: the pattern may not lower it);
      // an explicit level the scope cannot serve denies the op — an unchecked
      // level must never leave a button allowed
      if (String(get(ir.value, AQ.LEVEL)) === 'signed')
        return 'guard-invalid: level signed (the bus carries unsigned records only)';
      const mq = askToModelQuery(this.catalog, ir.value, { guard: true });
      if (!mq.ok) return `guard-invalid: ${String(get(mq.refusal, S.WHAT) ?? 'guard')}`;
      const shapes = [...this.catalog.shapes.values()].filter(s => mq.value.classNames.includes(s.wireName)).map(s => s.symbol);
      const ids = evalModelQuery(this.ctx(), shapes, mq.value.query).instances.map(i => i.id);
      if (!ids.includes(rec.id)) return `guard-unmet: ${op.requires}`;
    }
    return undefined;
  }

  /** `ASK( CAN( INSTANCE <id>, ?AGENT <did> ) )` -> `CAN( INSTANCE, *ALLOWED( NAME, ACTION ), *DENIED( NAME, WHY ) )`. */
  canAnswer(q: Tree): Tree {
    const id = String(get(q, S.INSTANCE));
    const agent = String(get(q, 'AGENT') ?? this.o.agent);
    const rec = this.pool.get(id);
    if (!rec) return refusal('not-found', 'CAN/INSTANCE', 'unknown instance');
    const kids: Tree[] = [t(S.INSTANCE, id)];
    for (const op of [...this.ops.values()].filter(o => o.on === rec.shape).sort((a, b) => a.name < b.name ? -1 : 1)) {
      const why = this.judge(op, rec, agent);
      kids.push(why === undefined
        ? t('ALLOWED', undefined, t(SD.NAME, op.name), t(SD.ACTION, undefined, t('INVOKE', undefined, t(SD.NAME, op.name), t(S.INSTANCE, id))))
        : t('DENIED', undefined, t(SD.NAME, op.name), t('WHY', why)));
    }
    return t('CAN', undefined, ...kids);
  }

  /** `EMIT( INVOKE( NAME, INSTANCE ) )`. Judged here first (a refusal is final); then the
   *  owner applies it: directly when this scope owns the record, else as an invocation tree
   *  on the bus that the owning tool judges again and turns into a new record version. */
  private async invoke(inv: Tree): Promise<Tree> {
    for (const c of inv.children ?? []) {
      if (!([SD.NAME, S.INSTANCE] as string[]).includes(c.symbol)) {
        return refusal('invalid', `INVOKE/${c.symbol}`, 'the INVOKE form is NAME + INSTANCE');
      }
    }
    const name = String(get(inv, SD.NAME)), id = String(get(inv, S.INSTANCE));
    const rec = this.pool.get(id);
    if (!rec) return refusal('not-found', 'INVOKE/INSTANCE');
    const op = this.ops.get(`${rec.shape}/${name}`);
    if (!op) return refusal('not-found', 'INVOKE/NAME', `no operation '${name}' on ${rec.shape}`);
    const why = this.judge(op, rec, this.o.agent);
    if (why) return refusal('not-allowed', 'INVOKE', why);
    if (op.owner === this.o.appletId && rec.source === this.o.appletId) return this.apply(op, rec, this.o.agent);
    const iid = `inv:${this.o.appletId}/${++this.n}`;
    await this.o.services.publishTree(this.metaTree(M.INV, [[M.IID, iid], [M.NAME, name], [M.INST, id], [M.BY, this.o.agent]]), this.o.topic);
    return t(S.RECEIPT, undefined, t('PENDING', iid));
  }

  private async apply(op: OpDef, rec: Rec, by: string): Promise<Tree> {
    const a = op.action;
    const full: Tree = { ...a, children: [t(S.INSTANCE, rec.id), ...(a.children ?? [])] };
    const r = await this.emit(t(S.EMIT, undefined, full));
    this.invocations.push({ id: '', name: op.name, instance: rec.id, by, outcome: r.symbol });
    return r;
  }

  private ingestMeta(e: SemTreeDataEvent): void {
    const kid = (l: string) => e.tree.children?.find(c => c.label === l)?.surface as string | undefined;
    if (e.tree.label === M.OP) {
      const def = JSON.parse(kid(M.DEF)!) as Tree;
      const op = this.readOp(def, e.sourceAppletId);
      if ('symbol' in op && !this.catalog.shapes.has(symbolName(String(get(def, 'ON'))))) { this.pendingOps.push({ def, owner: e.sourceAppletId }); return; }
      if ('symbol' in op) { this.dropped.push({ source: e.sourceAppletId, why: `operation: ${get(op, S.WHAT) ?? 'invalid'}` }); return; }
      this.ops.set(`${op.on}/${op.name}`, op);
      this.reanswer();
      return;
    }
    // an invocation: only the tool that declared the operation and owns the record acts on it
    const iid = kid(M.IID)!, name = kid(M.NAME)!, id = kid(M.INST)!, by = kid(M.BY)!;
    if (this.seenInv.has(iid)) return;
    this.seenInv.add(iid);
    const rec = this.pool.get(id);
    const op = rec && this.ops.get(`${rec.shape}/${name}`);
    if (!rec || !op || op.owner !== this.o.appletId || rec.source !== this.o.appletId) return;
    const why = this.judge(op, rec, by); // judged again by the owner: the invoker's check is advisory
    if (why) { this.invocations.push({ id: iid, name, instance: id, by, outcome: why }); return; }
    void this.apply(op, rec, by).then(() => { this.invocations[this.invocations.length - 1].id = iid; });
  }

  // ---------------- fold ----------------
  private ingest(e: SemTreeDataEvent): void {
    const tr = e.tree;
    if (tr.label === M.OP || tr.label === M.INV) { this.ingestMeta(e); return; }
    const shape = tr.label ? this.catalog.shapes.get(tr.label) : undefined;
    if (!shape) { this.dropped.push({ source: e.sourceAppletId, why: `no DESCRIBEd shape for root '${tr.label}'` }); return; }
    const kid = (l: string) => tr.children?.find(c => c.label === l)?.surface;
    let id = kid(R.ID) as string | undefined;
    const foreign = id === undefined;
    if (foreign) {
      const key = e.sourceAppletId + ':' + JSON.stringify(tr);
      id = this.foreignIds.get(key) ?? `moss:${e.sourceAppletId}/f${++this.foreignN}`;
      this.foreignIds.set(key, id);
    }
    const author = (kid(R.AUTHOR) as string) ?? `moss:applet:${e.sourceAppletId}`;
    const time = (kid(R.TIME) as string) ?? this.clock();
    const version = Number(kid(R.VERSION) ?? 1);
    const old = this.pool.get(id!);
    if (old && old.version >= version) return;
    if (tr.children?.some(c => c.label === R.DELETED)) { this.pool.delete(id!); this.reanswer(); return; }
    const fields = new Map<string, { values: TreeValue[]; author: string; time: string }>();
    for (const c of tr.children ?? []) {
      const f = c.label ? shape.fields.get(c.label) : undefined;
      if (!f) continue;
      const fv = fields.get(f.name) ?? { values: [], author, time };
      fv.values.push((c.surface ?? null) as TreeValue); fields.set(f.name, fv);
    }
    for (const req of shape.required) {
      if (!fields.has(shape.fields.get(req)!.name)) { this.dropped.push({ source: e.sourceAppletId, why: `${id}: required ${req} missing` }); return; }
    }
    this.pool.set(id!, { id: id!, shape: shape.symbol, author, created: old?.created ?? time, version, fields, source: e.sourceAppletId });
    this.reanswer();
  }

  // ---------------- ASK ----------------
  private ctx(): EvalCtx {
    return {
      pool: this.pool,
      isRelation: (shape, f) => [...(this.catalog.shapes.get(shape)?.fields.values() ?? [])].some(x => x.name === f && x.kind === 'relation'),
      fieldOfPredicate: iri => iri.replace(/^.*[/#]/, ''),
    };
  }

  /** A level the scope cannot serve must refuse (spec 8.10.1: "the scope MUST
   *  run the whole ASK or answer with a REFUSAL"; 8.13: `not-supported` = "this
   *  scope does not run that"). DESCRIBE claims `LEVELS ( UNSIGNED )`.
   *  'unverified' is the ModelQuery spelling of "don't withhold unsigned rows"
   *  — every row qualifies. 'signed' compiles to the executor's *default* (no
   *  wire flag), so it reaches the evaluator silently — on AD4M the executor
   *  filters proofValid, here nothing can. 'verified' is refused by the
   *  compiler too; naming it keeps this honest if the compile order changes.
   *  'unsigned'/'hosted'/… are refused `invalid` by the compiler — unchanged. */
  private levelRefusal(q: Tree): Tree | undefined {
    const lv = get(q, AQ.LEVEL);
    if (lv === undefined || String(lv) === 'unverified') return undefined;
    if (String(lv) === 'signed' || String(lv) === 'verified')
      return refusal('not-supported', 'QUERY/LEVEL',
        `level '${lv}' cannot be served: every record on the Moss bus is unsigned`);
    return undefined;
  }

  /** Annotated Semtrex in, MATCHES(META, RECORD*) out — the AD4M round-2 contract. */
  askSemtrex(semtrex: string): Tree {
    const ir = semtrexToQuery(semtrex);
    if (!ir.ok) return ir.refusal;
    const lr = this.levelRefusal(ir.value);
    if (lr) return lr;
    const mq = askToModelQuery(this.catalog, ir.value);
    if (!mq.ok) return mq.refusal;
    const shapes = [...this.catalog.shapes.values()].filter(s => mq.value.classNames.includes(s.wireName)).map(s => s.symbol);
    const res = evalModelQuery(this.ctx(), shapes, mq.value.query);
    return resultToMatches(res, ir.value);
  }

  private async ask(sig: Tree): Promise<Tree> {
    if (sig.provenance && sig.provenance.author !== this.o.agent) return refusal('not-allowed', 'AUTHOR', 'asks as this agent only');
    const live = child(sig, S.LIVE) !== undefined;
    let ans = this.answer(sig);
    if (live && ans.symbol !== S.REFUSAL) {
      const handle = `moss-live-${++this.n}`;
      ans = { ...ans, children: [t(S.HANDLE, handle), ...(ans.children ?? [])] };
      this.live.set(handle, { handle, ask: sig, last: JSON.stringify(ans) });
    }
    return ans;
  }

  private reanswer(): void {
    for (const l of this.live.values()) {
      const a = this.answer(l.ask);
      const full = { ...a, children: [t(S.HANDLE, l.handle), ...(a.children ?? [])] };
      const s = JSON.stringify(full);
      if (s === l.last) continue;
      l.last = s;
      for (const cb of this.listeners.get(l.handle) ?? []) cb(full);
    }
  }

  private answer(sig: Tree): Tree {
    // nothing the ASK carries may be dropped silently (spec 8.10.1): a LEVEL or
    // an unknown child must refuse, not vanish into the default answer
    for (const c of sig.children ?? []) {
      if (!([S.SCOPE, S.PATTERN, 'SEMTREX', S.ENVELOPE, S.LIVE, 'CAN'] as string[]).includes(c.symbol)) {
        return refusal('not-supported', `ASK/${c.symbol}`);
      }
    }
    const sc = child(sig, S.SCOPE);
    if (sc !== undefined && String(sc.value) !== this.o.topic) {
      return refusal('invalid', 'SCOPE', `this scope is '${this.o.topic}'`);
    }
    const can = child(sig, 'CAN');
    const semx = get(sig, 'SEMTREX');
    const p0 = get(sig, S.PATTERN);
    if ([can !== undefined, typeof semx === 'string', typeof p0 === 'string'].filter(Boolean).length > 1) {
      return refusal('invalid', 'ASK', 'one of PATTERN, SEMTREX or CAN');
    }
    if (can) {
      for (const c of can.children ?? []) {
        if (!([S.INSTANCE, 'AGENT'] as string[]).includes(c.symbol)) {
          return refusal('not-supported', `CAN/${c.symbol}`);
        }
      }
      if (child(sig, S.ENVELOPE)) return refusal('not-supported', 'ASK/ENVELOPE', 'an envelope has no meaning on CAN');
      return this.canAnswer(can);
    }
    if (typeof semx === 'string') {
      if (child(sig, S.ENVELOPE)) return refusal('not-supported', 'ASK/ENVELOPE', 'the annotated form carries meta in {…}');
      return this.askSemtrex(semx);
    }
    if (typeof p0 !== 'string') return refusal('invalid', 'ASK/PATTERN');
    // vector form is Ceptr-ordered (`.*,X`); the annotated surface is a set, so the `.*` gaps go
    const p = starFormToSet(p0).replace(/\.\*,\s*/g, '').replace(/,\s*\.\*/g, '').replace(/\$self/g, JSON.stringify(this.o.agent));
    // vector form: `*<c:X>` is the old "anywhere among children" capture
    const caps = [...p.matchAll(/<(\w+):([A-Z_]+)/g)].map(m => ({ cap: m[1], sym: m[2] }));
    const ir = semtrexToQuery(p.replace(/\*</g, '<'));
    if (!ir.ok) return ir.refusal;
    const lr = this.levelRefusal(ir.value);
    if (lr) return lr;
    let q = ir.value;
    const env = child(sig, S.ENVELOPE);
    if (env) {
      const extra: Tree[] = [];
      for (const c of env.children ?? []) {
        if (c.symbol === S.ORDER) {
          const k = String(get(c, S.KEY));
          const cap = caps.find(x => x.cap === k);
          const key = cap ? (this.fieldName(q, cap.sym) ?? k) : k;
          extra.push(t(AQ.ORDER, undefined, t(AQ.KEY, key), t(AQ.DIRECTION, String(get(c, S.DIRECTION) ?? 'ascending'))));
        } else if (c.symbol === S.LIMIT) extra.push(t(AQ.LIMIT, c.value));
        else if (c.symbol === S.OFFSET) extra.push(t(AQ.OFFSET, c.value));
        else if (c.symbol === S.COUNT) extra.push(t(AQ.COUNT));
        else return refusal('not-supported', `ENVELOPE/${c.symbol}`);
      }
      q = { ...q, children: [...(q.children ?? []), ...extra] };
    }
    const mq = askToModelQuery(this.catalog, q);
    if (!mq.ok) return mq.refusal;
    const shapes = [...this.catalog.shapes.values()].filter(s => mq.value.classNames.includes(s.wireName));
    const res = evalModelQuery(this.ctx(), shapes.map(s => s.symbol), { ...mq.value.query, properties: undefined });
    const out: Tree[] = [];
    if (res.totalCount !== undefined) out.push(t(S.TOTAL, res.totalCount));
    for (const inst of res.instances) {
      const rec = this.pool.get(inst.id)!;
      const shape = this.catalog.shapes.get(rec.shape)!;
      const kids: Tree[] = [{ symbol: S.INSTANCE, value: rec.id, provenance: { author: rec.author, time: rec.created } }, t(SD.SHAPE, shape.name)];
      for (const { cap, sym } of caps) {
        const f = shape.fields.get(sym);
        const fv = f && rec.fields.get(f.name);
        if (!fv) continue;
        kids.push(t(cap, undefined, ...fv.values.map(v => ({ symbol: sym, value: v, provenance: { author: fv.author, time: fv.time } }))));
      }
      out.push(t(S.MATCH, undefined, ...kids));
    }
    return t(S.MATCHES, undefined, ...out);
  }

  private fieldName(q: Tree, sym: string): string | undefined {
    for (const s of children(q, AQ.SHAPE)) {
      const e = [...this.catalog.shapes.values()].find(x => x.name === s.value);
      const f = e?.fields.get(sym);
      if (f) return f.name;
    }
    return undefined;
  }
}

/**
 * The Ceptr star form a hydrating client sends (We's backend-scope `patternFor`):
 *   `/X(<a:A>|<b:B>|.)*`                      every child, captured when it is A or B
 *   `/X(<star>,<f:F="v">,<star>)`             the same, narrowed by one value test
 * The annotated surface reads children as a SET, so both become
 *   `/X(<a:A?>,<b:B?>)` / `/X(<a:A?>,<f:F="v">)`  (optional captures: a missing field keeps the row).
 */
export function starFormToSet(p: string): string {
  const m = /^\/([A-Z_][A-Z0-9_]*)\((.*)\)\*?$/.exec(p.trim());
  if (!m) return p;
  const [, sym, body] = m;
  const star = /\(((?:<\w+:[A-Z_][A-Z0-9_]*>\|)*)\.\)\*/g;
  const isStarOnly = /^((?:<\w+:[A-Z_][A-Z0-9_]*>\|)*)\.$/.exec(body);
  const opt = (alts: string) => [...alts.matchAll(/<(\w+):([A-Z_][A-Z0-9_]*)>/g)].map(c => ({ cap: c[1], sym: c[2] }));
  if (isStarOnly) {
    const caps = opt(isStarOnly[1]);
    return caps.length ? `/${sym}(${caps.map(c => `<${c.cap}:${c.sym}?>`).join(',')})` : `/${sym}`;
  }
  if (!star.test(body)) return p;
  star.lastIndex = 0;
  const tests = body.replace(star, '').split(',').map(s => s.trim()).filter(Boolean);
  const all = [...body.matchAll(star)].flatMap(x => opt(x[1]));
  const tested = new Set(tests.map(s => /^<(\w+):/.exec(s)?.[1]));
  const seen = new Set<string>();
  const free = all.filter(c => !tested.has(c.cap) && !seen.has(c.cap) && seen.add(c.cap));
  return `/${sym}(${[...free.map(c => `<${c.cap}:${c.sym}?>`), ...tests].join(',')})`;
}

export function createMossSemtreeScope(o: MossScopeOptions): Scope & MossSemtreeScope {
  return new MossSemtreeScope(o);
}
