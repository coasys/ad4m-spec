/**
 * ask.ts — the shape-relative ASK tree (spec draft §8.10a) → AD4M
 * `ModelQueryInput` JSON, and a `ModelQueryResult` → `MATCHES` tree.
 *
 * Experiment 2026-12-15 (Nico): do not rebuild SPARQL and do not stretch
 * Semtrex into a query language. The ASK body is a semtree whose parts are
 * ModelQuery's own fields (ad4m rust-executor
 * `perspectives/model_query/types.rs` `ModelQueryInput` L514-609,
 * `Scope::Traverse` L289-399, `ProjectionInput` L472-504,
 * `ModelQueryResult` L628-638; core `model/types.ts` `Query` L381ff).
 *
 *   QUERY
 *     SHAPE "Task"                    (repeat = union -> classNames)
 *     WHERE ( <clause>* )             -> where
 *     SCOPE ( ANCHOR "id"+, VIA "rel" | PREDICATE "iri",
 *             DIRECTION "in"|"out", TRANSITIVE, MAX_DEPTH n,
 *             LEVELS (N n)*, PER_ANCHOR n )      -> parent (Traverse)
 *     SELECT ( FIELD "title" )*       -> properties
 *     INCLUDE "rel" ( WHERE, ORDER, LIMIT, SELECT, INCLUDE )  -> include
 *     PROJECT "as" ( FROM "rel", COUNT, TRANSITIVE, WHERE, ORDER, LIMIT ) -> $as
 *     ORDER ( KEY "f", DIRECTION "descending" )*  -> order
 *     LIMIT n, OFFSET n, AFTER "cursor", COUNT
 *     LEVEL "signed" | "unverified"   -> includeUnverified (default signed)
 *
 *   <clause> := FIELD "f" ( <op>* ) | OR ( AND(<clause>*)* ) | AND (..)
 *             | NOT ( <clause>* ) | BY "did" | CREATED ( <op> )
 *   <op>     := EQ v | NE v | IN (V v)* | LT | LTE | GT | GTE | CONTAINS v
 *             | EXISTS | ABSENT | BY "did" | SOME (<clause>*) | NONE (<clause>*)
 *
 * Anything with no ModelQuery field is a REFUSAL not-supported naming the
 * smallest extension that would carry it. Nothing is dropped.
 */

import { type Tree, type TreeValue, child, children, get, refusal, t, S } from '@ad4m-spec/core';
import { type ShapeCatalog, type ShapeEntry, type FieldMeta } from './shapes.js';

export const AQ = {
  QUERY: 'QUERY', SHAPE: 'SHAPE', WHERE: 'WHERE', SCOPE: 'SCOPE', SELECT: 'SELECT',
  INCLUDE: 'INCLUDE', PROJECT: 'PROJECT', ORDER: 'ORDER', KEY: 'KEY', DIRECTION: 'DIRECTION',
  LIMIT: 'LIMIT', OFFSET: 'OFFSET', AFTER: 'AFTER', COUNT: 'COUNT', LEVEL: 'LEVEL',
  FIELD: 'FIELD', OR: 'OR', AND: 'AND', NOT: 'NOT', BY: 'BY', CREATED: 'CREATED',
  EQ: 'EQ', NE: 'NE', IN: 'IN', V: 'V', LT: 'LT', LTE: 'LTE', GT: 'GT', GTE: 'GTE',
  CONTAINS: 'CONTAINS', EXISTS: 'EXISTS', ABSENT: 'ABSENT', SOME: 'SOME', NONE: 'NONE',
  ANCHOR: 'ANCHOR', VIA: 'VIA', PREDICATE: 'PREDICATE', TRANSITIVE: 'TRANSITIVE',
  MAX_DEPTH: 'MAX_DEPTH', LEVELS: 'LEVELS', N: 'N', PER_ANCHOR: 'PER_ANCHOR', FROM: 'FROM',
  AT: 'AT',
  // result
  MATCHES: 'MATCHES', META: 'META', TOTAL: 'TOTAL', NEXT_CURSOR: 'NEXT_CURSOR',
  RECORD: 'RECORD', ID: 'ID', INCLUDED: 'INCLUDED', PROJECTED: 'PROJECTED',
} as const;

type J = Record<string, unknown>;
export interface AskModelQuery { classNames: string[]; query: J }
type Res<T> = { ok: true; value: T } | { ok: false; refusal: Tree };
const ok = <T>(v: T): Res<T> => ({ ok: true, value: v });
const no = (what: string, msg: string): Res<never> =>
  ({ ok: false, refusal: refusal('not-supported', what, msg) });
const inv = (what: string, msg: string): Res<never> =>
  ({ ok: false, refusal: refusal('invalid', what, msg) });

export interface AskOpts {
  /** The query is a flow guard (REQUIRES / FROM_ROLE): the signed floor
   *  holds and LEVEL may not lower it (FINDINGS B1). */
  guard?: boolean;
  /** Predicate namespace the adapter installs with (default spec://). */
  namespace?: string;
}

const LEVELS_ORDER = ['unverified', 'signed', 'verified'];

function fieldByName(shapes: ShapeEntry[], name: string): FieldMeta | undefined {
  for (const s of shapes) for (const f of s.fields.values()) if (f.name === name) return f;
  return undefined;
}

function num(v: TreeValue | undefined, what: string): Res<number> {
  return typeof v === 'number' ? ok(v) : inv(what, 'needs a number');
}

interface Ctx { catalog: ShapeCatalog; shapes: ShapeEntry[]; path: string; namespace: string }

function targetShapes(ctx: Ctx, f: FieldMeta): ShapeEntry[] {
  if (f.target === undefined) return [];
  const e = ctx.catalog.resolve(f.target);
  return e ? [e] : [];
}

function opsFor(ctx: Ctx, f: FieldMeta, ops: Tree[], what: string): Res<unknown> {
  const out: J = {};
  for (const o of ops) {
    const w = `${what}/${o.symbol}`;
    switch (o.symbol) {
      case AQ.EQ: out.eq = o.value; break;
      case AQ.NE: out.not = o.value; break;
      case AQ.IN: out.in = children(o, AQ.V).map(c => c.value); break;
      case AQ.LT: case AQ.LTE: case AQ.GT: case AQ.GTE: {
        // executor lt/lte/gt/gte are f64 (types.rs L28-40)
        if (f.kind === 'relation') return no(w, 'a range on a relation; ranges are on values');
        const n = num(o.value, w); if (!n.ok) return n;
        out[o.symbol.toLowerCase()] = n.value; break;
      }
      case AQ.CONTAINS: out.contains = o.value; break;
      case AQ.EXISTS:
        // scalar presence: the idiom query.ts already uses (header L13)
        if (f.kind === 'relation') out.some = {}; else out.contains = ''; break;
      case AQ.ABSENT:
        if (f.kind === 'relation') out.none = {}; else out.eq = null; break;
      case AQ.BY: out.author = o.value; break; // WhereOps.author: per-link author (L59-64)
      case AQ.SOME: case AQ.NONE: {
        if (f.kind !== 'relation') return inv(w, `${f.name} is not a relation`);
        const inner = clauses({ ...ctx, shapes: targetShapes(ctx, f), path: w }, o.children ?? []);
        if (!inner.ok) return inner;
        out[o.symbol.toLowerCase()] = inner.value; break;
      }
      case AQ.COUNT:
        return no(w, 'a count test inside where: ModelQueryInput has no count op on a relation '
          + '(only the flow-side ModelQuery.count {min,max}, shacl_parser.rs L321). '
          + 'Smallest extension: WhereOps.count: {lt|lte|gt|gte} on a relation, or a where on a $projection key.');
      case AQ.LEVEL:
        return no(w, 'a level per field: ModelQuery has one proofValid switch per query '
          + '(includeUnverified, types.rs L601). Write LEVEL on the QUERY.');
      case AQ.AT:
        return no(w, 'a time test on one field\'s link: WhereOps has a per-link author but no '
          + 'per-link timestamp op. Smallest extension: WhereOps.at: {lt|gt} beside author.');
      default: return inv(w, `unknown operator ${o.symbol}`);
    }
  }
  // a lone eq is the bare value (WhereCondition::eq_normalized)
  const keys = Object.keys(out);
  if (keys.length === 1 && keys[0] === 'eq') return ok(out.eq);
  return ok(out);
}

function clauses(ctx: Ctx, items: Tree[]): Res<J> {
  const where: J = {};
  const ands: J[] = [];
  for (const c of items) {
    const what = `${ctx.path}/${c.symbol}`;
    if (c.symbol === AQ.FIELD) {
      const name = String(c.value);
      const f = fieldByName(ctx.shapes, name);
      if (f === undefined) return inv(`${what}/${name}`, 'no such field on the shape');
      const r = opsFor(ctx, f, c.children ?? [], `${what}/${name}`);
      if (!r.ok) return r;
      if (name in where) ands.push({ [name]: r.value }); else where[name] = r.value;
    } else if (c.symbol === AQ.OR || c.symbol === AQ.AND) {
      const branches: J[] = [];
      for (const b of c.children ?? []) {
        const r = clauses({ ...ctx, path: what }, b.symbol === AQ.AND ? (b.children ?? []) : [b]);
        if (!r.ok) return r;
        branches.push(r.value);
      }
      // a second OR group must not overwrite the first (vector 66): AND them
      if (c.symbol === AQ.AND) ands.push(...branches);
      else if ('OR' in where) ands.push({ OR: branches }); else where.OR = branches;
    } else if (c.symbol === AQ.NOT) {
      const r = clauses({ ...ctx, path: what }, c.children ?? []);
      if (!r.ok) return r;
      if ('NOT' in where) ands.push({ NOT: r.value }); else where.NOT = r.value;
    } else if (c.symbol === AQ.BY) {
      where.author = c.value;
    } else if (c.symbol === AQ.CREATED) {
      const o = (c.children ?? [])[0];
      if (!o || ![AQ.LT, AQ.LTE, AQ.GT, AQ.GTE].includes(o.symbol as 'LT')) return inv(what, 'CREATED needs LT/LTE/GT/GTE');
      const ms = typeof o.value === 'number' ? o.value : Date.parse(String(o.value));
      if (Number.isNaN(ms)) return inv(what, 'not a time');
      where.createdAt = { [o.symbol.toLowerCase()]: ms };
    } else if (c.symbol === AQ.LEVEL) {
      return no(what, 'LEVEL inside WHERE: it is a query-wide switch, write it on the QUERY');
    } else {
      return inv(what, `unknown clause ${c.symbol}`);
    }
  }
  if (ands.length > 0) where.AND = ands;
  return ok(where);
}

function orderOf(ctx: Ctx, q: Tree, projections: Set<string>): Res<[string, 'ASC' | 'DESC'][] | undefined> {
  const os = children(q, AQ.ORDER);
  if (os.length === 0) return ok(undefined);
  const out: [string, 'ASC' | 'DESC'][] = [];
  for (const o of os) {
    const key = String(get(o, AQ.KEY));
    const dir = get(o, AQ.DIRECTION) === 'descending' ? 'DESC' : 'ASC';
    // a projected count sorts as `$name` (query.rs L838-852: SortKey::Projection,
    // count projections only, single key, pushed into the SPARQL page)
    if (projections.has(key)) {
      if (os.length > 1) return no(`${ctx.path}/ORDER/${key}`, 'order by a count plus another key: the executor pushes one sort key (query.rs L217-220)');
      out.push([`$${key}`, dir]); continue;
    }
    const prop = key === 'created' ? 'timestamp' : key;
    if (key !== 'created' && key !== 'id' && fieldByName(ctx.shapes, key) === undefined) {
      return inv(`${ctx.path}/ORDER/${key}`, 'no such field');
    }
    out.push([prop, dir]);
  }
  return ok(out);
}

function body(ctx: Ctx, q: Tree, top: boolean, opts: AskOpts): Res<J> {
  const out: J = {};
  const w = child(q, AQ.WHERE);
  if (w) {
    const r = clauses({ ...ctx, path: `${ctx.path}/WHERE` }, w.children ?? []);
    if (!r.ok) return r;
    if (Object.keys(r.value).length) out.where = r.value;
  }
  const sel = child(q, AQ.SELECT);
  if (sel) {
    const props = children(sel, AQ.FIELD).map(f => String(f.value));
    for (const p of props) if (!fieldByName(ctx.shapes, p)) return inv(`${ctx.path}/SELECT/${p}`, 'no such field');
    out.properties = props;
  }
  // PROJECT → $as (ProjectionInput, types.rs L472-504)
  const projNames = new Set<string>();
  const projections: J = {};
  for (const p of children(q, AQ.PROJECT)) {
    const as = String(p.value);
    const from = String(get(p, AQ.FROM));
    const f = fieldByName(ctx.shapes, from);
    const what = `${ctx.path}/PROJECT/${as}`;
    if (!f || f.kind !== 'relation') return inv(what, `FROM ${from} is not a relation`);
    const pj: J = { from };
    if (child(p, AQ.COUNT)) pj.count = true;
    if (child(p, AQ.TRANSITIVE)) pj.transitive = true;
    if (f.target) pj.targetClassName = ctx.catalog.resolve(f.target)?.wireName ?? f.target;
    const pw = child(p, AQ.WHERE);
    if (pw) {
      const r = clauses({ ...ctx, shapes: targetShapes(ctx, f), path: `${what}/WHERE` }, pw.children ?? []);
      if (!r.ok) return r;
      pj.where = r.value;
    }
    const lim = get(p, AQ.LIMIT); if (lim !== undefined) pj.limit = lim;
    projNames.add(as);
    projections[`$${as}`] = pj;
  }
  // INCLUDE → include sub-query (IncludeValue::SubQuery, types.rs L460-468)
  const include: J = {};
  for (const inc of children(q, AQ.INCLUDE)) {
    const rel = String(inc.value);
    const f = fieldByName(ctx.shapes, rel);
    const what = `${ctx.path}/INCLUDE/${rel}`;
    if (!f || f.kind !== 'relation') {
      return no(what, `${rel} is not an outbound relation of the shape. Inbound includes: `
        + 'use SCOPE DIRECTION "in" for a search, or declare the inverse relation on the shape.');
    }
    if (!inc.children?.length) { include[rel] = true; continue; }
    const r = body({ ...ctx, shapes: targetShapes(ctx, f), path: what }, inc, false, opts);
    if (!r.ok) return r;
    include[rel] = r.value;
  }
  if (Object.keys(include).length) out.include = include;
  // `$` keys ride in `projections` on the wire (types.rs L524; core
  // Ad4mModel routes `$`-keys of the TS IncludeMap there, Ad4mModel.test.ts L1801)
  if (Object.keys(projections).length) out.projections = projections;
  const ord = orderOf(ctx, q, projNames);
  if (!ord.ok) return ord;
  if (ord.value) out.order = ord.value;
  for (const [sym, key] of [[AQ.LIMIT, 'limit'], [AQ.OFFSET, 'offset']] as const) {
    const v = get(q, sym);
    if (v !== undefined) { const n = num(v, `${ctx.path}/${sym}`); if (!n.ok) return n; out[key] = n.value; }
  }
  const after = child(q, AQ.AFTER);
  if (after) {
    if (!top) return no(`${ctx.path}/AFTER`, 'a cursor on an include: the executor pages top-level queries only (types.rs L533-537)');
    if (out.order && !(out.order as [string, string][]).every(([k]) => k === 'timestamp')) {
      return no(`${ctx.path}/AFTER`, 'cursor with a non-timestamp order (cursor.rs: keyset on timestamp only). Use OFFSET.');
    }
    out.after = after.value ?? '';
  }
  if (child(q, AQ.COUNT)) {
    if (!top) return no(`${ctx.path}/COUNT`, 'total of an include: use PROJECT … COUNT');
    out.count = true;
  }
  return ok(out);
}

function scopeOf(ctx: Ctx, s: Tree): Res<J> {
  const what = `${ctx.path}/SCOPE`;
  const ids = children(s, AQ.ANCHOR).map(a => String(a.value));
  if (ids.length === 0) {
    return no(`${what}/ANCHOR`, 'a walk with no anchor ("every pair reachable"): Scope::Traverse '
      + 'walks from named anchors only (types.rs L311-318). Bind the anchor, or extend with ANCHOR as a sub-query.');
  }
  const via = get(s, AQ.VIA);
  const pred = get(s, AQ.PREDICATE);
  const sc: J = { ids };
  if (via !== undefined) {
    // the relation is declared on the shape whose instances own the link:
    // DIRECTION out → the anchor's shape (unknown here: pass by name);
    // DIRECTION in → the queried shape.
    // the relation's statement predicate: its bound PREDICATE IRI, else the
    // namespace + name the adapter installs (shapes.ts L174)
    const name = String(via);
    let iri: string | undefined;
    for (const e of ctx.catalog.shapes.values()) {
      for (const f of e.fields.values()) {
        if (f.name !== name || f.kind !== 'relation') continue;
        const r = e.def?.children?.find(c => c.symbol === 'RELATION' && get(c, 'NAME') === name);
        iri = (r && (get(r, 'PREDICATE') as string | undefined)) ?? `${ctx.namespace}${name}`;
      }
    }
    if (iri === undefined) return inv(`${what}/VIA/${name}`, 'no shape declares this relation');
    sc.predicate = iri;
  } else if (pred !== undefined) sc.predicate = String(pred);
  const dir = get(s, AQ.DIRECTION);
  if (dir === 'in' || dir === 'out') sc.direction = dir;
  if (child(s, AQ.TRANSITIVE)) sc.transitive = true;
  const md = get(s, AQ.MAX_DEPTH); if (md !== undefined) sc.maxDepth = md;
  const lv = child(s, AQ.LEVELS); if (lv) sc.levels = children(lv, AQ.N).map(n => n.value);
  const pa = get(s, AQ.PER_ANCHOR); if (pa !== undefined) sc.limitPerAnchor = pa;
  if (sc.transitive && sc.levels) return inv(what, 'TRANSITIVE and LEVELS together (refused by the executor too, types.rs L367-371)');
  return ok(sc);
}

/** ASK QUERY tree → ModelQueryInput JSON. */
export function askToModelQuery(catalog: ShapeCatalog, q: Tree, opts: AskOpts = {}): Res<AskModelQuery> {
  if (q.symbol !== AQ.QUERY) return inv('QUERY', 'the ASK body must be a QUERY tree');
  const shapes: ShapeEntry[] = [];
  for (const s of children(q, AQ.SHAPE)) {
    const e = catalog.resolve(String(s.value));
    if (!e) return inv(`QUERY/SHAPE/${s.value}`, 'unknown shape');
    shapes.push(e);
  }
  if (shapes.length === 0) return inv('QUERY/SHAPE', 'a QUERY names at least one shape');
  const ctx: Ctx = { catalog, shapes, path: 'QUERY', namespace: opts.namespace ?? 'spec://' };
  const b = body(ctx, q, true, opts);
  if (!b.ok) return b;
  const query = b.value;
  const sc = child(q, AQ.SCOPE);
  if (sc) { const r = scopeOf(ctx, sc); if (!r.ok) return r; query.parent = r.value; }
  // LEVEL: the executor withholds rows whose links lack proofValid=true
  // unless includeUnverified (types.rs L593-601, sparql_builder.rs L486).
  const level = get(q, AQ.LEVEL);
  if (level !== undefined) {
    const i = LEVELS_ORDER.indexOf(String(level));
    if (i < 0) return inv('QUERY/LEVEL', `unknown level ${level}`);
    if (level === 'verified') {
      return no('QUERY/LEVEL', 'verified (signed AND the signer resolvable to a held identity) has no '
        + 'ModelQuery switch: proofValid is the only gate. Smallest extension: minLevel: "verified".');
    }
    if (level === 'unverified') {
      if (opts.guard) return no('QUERY/LEVEL', 'a flow guard may not lower the signed floor (spec B1)');
      query.includeUnverified = true;
    }
  }
  return ok({ classNames: shapes.map(s => s.wireName), query });
}

/** ModelQueryResult → MATCHES ( META (...), RECORD* ). */
export function resultToMatches(
  result: { instances: J[]; totalCount?: number; nextCursor?: string },
  q: Tree,
): Tree {
  const meta: Tree[] = [];
  if (result.totalCount !== undefined) meta.push(t(AQ.TOTAL, result.totalCount));
  if (result.nextCursor !== undefined) meta.push(t(AQ.NEXT_CURSOR, result.nextCursor));
  const ords = children(q, AQ.ORDER);
  // the executor's tie-break is the id; say so, so a reader can reproduce it
  meta.push(...ords, t(AQ.ORDER, undefined, t(AQ.KEY, 'id'), t(AQ.DIRECTION, 'ascending')));
  const rec = (inst: J): Tree => {
    const kids: Tree[] = [];
    for (const [k, v] of Object.entries(inst)) {
      if (k === 'id') continue;
      if (k.startsWith('$')) { kids.push(t(AQ.PROJECTED, k.slice(1), ...toVal(v))); continue; }
      if (Array.isArray(v) && v.some(x => x && typeof x === 'object')) {
        kids.push(t(AQ.INCLUDED, k, ...v.map(x => rec(x as J)))); continue;
      }
      if (v && typeof v === 'object' && !Array.isArray(v)) { kids.push(t(AQ.INCLUDED, k, rec(v as J))); continue; }
      kids.push(t(AQ.FIELD, k, ...toVal(v)));
    }
    return t(AQ.RECORD, undefined, t(AQ.ID, String(inst.id)), ...kids);
  };
  return t(AQ.MATCHES, undefined, t(AQ.META, undefined, ...meta), ...result.instances.map(rec));
}

function toVal(v: unknown): Tree[] {
  if (Array.isArray(v)) return v.map(x => t(AQ.V, x as TreeValue));
  return [t(S.VALUE, v as TreeValue)];
}
