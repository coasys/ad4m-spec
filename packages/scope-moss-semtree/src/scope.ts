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
      t(S.SOCIAL_DNA, undefined, table, ...shapes.map(s => cloneTree(s.def!))),
      t(S.CAPABILITIES, undefined,
        t(S.PATTERN, undefined, ...['SEQUENCE', 'ALTERNATION', 'CAPTURES', 'VALUE_SET', 'RANGES', 'CONTAINS', 'ANNOTATED'].map(x => t(x))),
        t(S.ENVELOPE, undefined, t(S.ORDER), t(S.LIMIT), t(S.OFFSET), t(S.COUNT)),
        t(S.LIVE),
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

  // ---------------- fold ----------------
  private ingest(e: SemTreeDataEvent): void {
    const tr = e.tree;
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

  /** Annotated Semtrex in, MATCHES(META, RECORD*) out — the AD4M round-2 contract. */
  askSemtrex(semtrex: string): Tree {
    const ir = semtrexToQuery(semtrex);
    if (!ir.ok) return ir.refusal;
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
    const semx = get(sig, 'SEMTREX');
    if (typeof semx === 'string') return this.askSemtrex(semx);
    const p0 = get(sig, S.PATTERN);
    if (typeof p0 !== 'string') return refusal('invalid', 'ASK/PATTERN');
    // vector form is Ceptr-ordered (`.*,X`); the annotated surface is a set, so the `.*` gaps go
    const p = p0.replace(/\.\*,\s*/g, '').replace(/,\s*\.\*/g, '').replace(/\$self/g, JSON.stringify(this.o.agent));
    // vector form: `*<c:X>` is the old "anywhere among children" capture
    const caps = [...p.matchAll(/<(\w+):([A-Z_]+)/g)].map(m => ({ cap: m[1], sym: m[2] }));
    const ir = semtrexToQuery(p.replace(/\*</g, '<'));
    if (!ir.ok) return ir.refusal;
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

export function createMossSemtreeScope(o: MossScopeOptions): Scope & MossSemtreeScope {
  return new MossSemtreeScope(o);
}
