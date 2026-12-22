/**
 * mq-eval.ts — run the ModelQueryInput JSON that `askToModelQuery`
 * produces (adapter-ad4m/src/ask.ts, unchanged) over records folded from
 * the Moss semtree pool. This is the piece AD4M's rust executor plays on
 * the AD4M side; Moss has no query engine beyond a boolean Semtrex match,
 * so the adapter brings one. Only the fields askToModelQuery emits are
 * handled; anything else throws (no silent drop).
 */
import type { TreeValue } from '@ad4m-spec/core';

export interface FieldVal { values: TreeValue[]; author: string; time: string }
export interface Rec {
  id: string;
  /** shape symbol, e.g. TASK */
  shape: string;
  author: string;
  /** ISO time */
  created: string;
  version: number;
  /** field NAME (lower, as in the shape) -> values */
  fields: Map<string, FieldVal>;
  /** where the record came from: own applet or another Moss tool */
  source: string;
}

type J = Record<string, any>;
export interface EvalCtx {
  pool: Map<string, Rec>;
  /** relation field name -> true */
  isRelation: (shape: string, field: string) => boolean;
  /** relation name from a predicate IRI (`spec://subtasks` -> subtasks) */
  fieldOfPredicate: (iri: string) => string;
}

const OPS = new Set(['eq', 'not', 'in', 'lt', 'lte', 'gt', 'gte', 'contains', 'some', 'none', 'author']);

export function evalModelQuery(ctx: EvalCtx, shapes: string[], q: J, rows?: Rec[]): { instances: J[]; totalCount?: number; nextCursor?: string } {
  for (const k of Object.keys(q)) {
    if (!['where', 'properties', 'include', 'projections', 'order', 'limit', 'offset', 'after', 'count', 'parent', 'includeUnverified'].includes(k)) {
      throw new Error(`mq-eval: unsupported ModelQuery field '${k}'`);
    }
  }
  let rs = rows ?? [...ctx.pool.values()].filter(r => shapes.includes(r.shape));
  if (q.parent) rs = rs.filter(r => inParent(ctx, r, q.parent));
  if (q.where) rs = rs.filter(r => whereOk(ctx, r, q.where));
  // projections first: order may use them
  const proj = new Map<Rec, J>();
  for (const r of rs) {
    const p: J = {};
    for (const [k, spec] of Object.entries<J>(q.projections ?? {})) {
      if (!spec.count) throw new Error(`mq-eval: projection ${k} without count`);
      p[k] = spec.transitive ? closure(ctx, r.id, spec.from).size : targets(ctx, r, spec.from).length;
    }
    proj.set(r, p);
  }
  const order: [string, string][] = q.order ?? [];
  const keyOf = (r: Rec, k: string): any =>
    k === 'timestamp' ? r.created : k.startsWith('$') ? proj.get(r)![k] : r.fields.get(k)?.values[0];
  rs = [...rs].sort((a, b) => {
    for (const [k, d] of order) {
      const x = keyOf(a, k), y = keyOf(b, k);
      if (x === y) continue;
      const c = x === undefined ? 1 : y === undefined ? -1 : x < y ? -1 : 1;
      return d === 'DESC' ? -c : c;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const total = rs.length;
  if (typeof q.after === 'string' && q.after !== '') {
    const i = rs.findIndex(r => r.id === q.after);
    rs = i < 0 ? rs : rs.slice(i + 1);
  }
  if (q.offset) rs = rs.slice(q.offset);
  let nextCursor: string | undefined;
  if (q.limit !== undefined) {
    if (rs.length > q.limit) nextCursor = rs[q.limit - 1]?.id;
    rs = rs.slice(0, q.limit);
  }
  const instances = rs.map(r => {
    const out: J = { id: r.id };
    const props: string[] | undefined = q.properties;
    for (const [name, fv] of r.fields) {
      if (ctx.isRelation(r.shape, name)) continue;
      if (props && !props.includes(name)) continue;
      out[name] = fv.values.length === 1 ? fv.values[0] : fv.values;
    }
    for (const [rel, sub] of Object.entries<J | true>(q.include ?? {})) {
      const ts = targets(ctx, r, rel);
      const subq: J = sub === true ? {} : sub;
      const shapesOf = [...new Set(ts.map(x => x.shape))];
      out[rel] = evalModelQuery(ctx, shapesOf, subq, ts).instances;
    }
    Object.assign(out, proj.get(r));
    return out;
  });
  return { instances, ...(q.count ? { totalCount: total } : {}), ...(nextCursor ? { nextCursor } : {}) };
}

function targets(ctx: EvalCtx, r: Rec, rel: string): Rec[] {
  return (r.fields.get(rel)?.values ?? []).map(v => ctx.pool.get(String(v))).filter((x): x is Rec => !!x);
}

function closure(ctx: EvalCtx, id: string, rel: string, maxDepth?: number): Set<string> {
  const seen = new Set<string>();
  let frontier = [id];
  for (let depth = 0; frontier.length && (maxDepth === undefined || depth < maxDepth); depth++) {
    const next: string[] = [];
    for (const cur of frontier) {
      const rec = ctx.pool.get(cur);
      if (!rec) continue;
      for (const t of targets(ctx, rec, rel)) if (!seen.has(t.id)) { seen.add(t.id); next.push(t.id); }
    }
    frontier = next;
  }
  return seen;
}

/** Scope::Traverse (executor types.rs L289-399, sparql_builder.rs):
 *  'out' = anchor --rel--> row (the anchor owns the link; the serde default),
 *  'in'  = row --rel--> anchor. A walk (transitive) excludes its anchors —
 *  in a cycle `a→b→a` would otherwise return a as its own descendant. */
function inParent(ctx: EvalCtx, r: Rec, p: J): boolean {
  const rel = ctx.fieldOfPredicate(p.predicate);
  if (p.levels !== undefined) throw new Error('mq-eval: parent.levels (per-level breadth) is not implemented');
  if (p.limitPerAnchor !== undefined) throw new Error('mq-eval: parent.limitPerAnchor is not implemented');
  if (p.maxDepth !== undefined && !p.transitive) throw new Error('mq-eval: parent.maxDepth needs transitive (the executor refuses it too)');
  if (p.direction !== undefined && p.direction !== 'in' && p.direction !== 'out') throw new Error(`mq-eval: parent.direction '${p.direction}'`);
  const dir = p.direction ?? 'out';
  const ids = p.ids as string[];
  // every anchor is excluded, also one that another anchor reaches (sparql_builder.rs not_in_filter)
  if (p.transitive && ids.includes(r.id)) return false;
  return ids.some(a => {
    if (dir === 'out') {
      // anchor --rel--> row
      if (p.transitive) return closure(ctx, a, rel, p.maxDepth).has(r.id);
      const anc = ctx.pool.get(a);
      return !!anc && targets(ctx, anc, rel).some(x => x.id === r.id);
    }
    // row --rel--> anchor
    if (p.transitive) return closure(ctx, r.id, rel, p.maxDepth).has(a);
    return (r.fields.get(rel)?.values ?? []).map(String).includes(a);
  });
}

function whereOk(ctx: EvalCtx, r: Rec, w: J): boolean {
  for (const [k, v] of Object.entries<any>(w)) {
    if (k === 'OR') { if (!(v as J[]).some(x => whereOk(ctx, r, x))) return false; continue; }
    if (k === 'AND') { if (!(v as J[]).every(x => whereOk(ctx, r, x))) return false; continue; }
    if (k === 'NOT') { if (whereOk(ctx, r, v)) return false; continue; }
    if (k === 'createdAt') { if (!opsOk([Date.parse(r.created)], v)) return false; continue; }
    if (k === 'author') { if (r.author !== v) return false; continue; }
    const fv = r.fields.get(k);
    if (ctx.isRelation(r.shape, k)) {
      const ts = targets(ctx, r, k);
      if (v && typeof v === 'object' && !Array.isArray(v) && ('some' in v || 'none' in v)) {
        if ('some' in v && !ts.some(x => whereOk(ctx, x, v.some))) return false;
        if ('none' in v && ts.some(x => whereOk(ctx, x, v.none))) return false;
        continue;
      }
    }
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      for (const op of Object.keys(v)) if (!OPS.has(op)) throw new Error(`mq-eval: op '${op}'`);
      if (v.author !== undefined && fv?.author !== v.author) return false;
      const { author: _a, ...ops } = v;
      if (!opsOk(fv?.values ?? [], ops, fv !== undefined)) return false;
    } else if (Array.isArray(v)) {
      if (!(fv?.values ?? []).some(x => v.includes(x))) return false;
    } else if (!(fv?.values ?? []).includes(v)) return false;
  }
  return true;
}

function opsOk(vals: TreeValue[], ops: J, present = vals.length > 0): boolean {
  for (const [op, a] of Object.entries<any>(ops)) {
    const any = (f: (x: any) => boolean) => vals.some(f);
    switch (op) {
      case 'eq': if (!any(x => x === a)) return false; break;
      case 'not': if (any(x => x === a)) return false; break;
      case 'in': if (!any(x => a.includes(x))) return false; break;
      case 'lt': if (!any(x => x < a)) return false; break;
      case 'lte': if (!any(x => x <= a)) return false; break;
      case 'gt': if (!any(x => x > a)) return false; break;
      case 'gte': if (!any(x => x >= a)) return false; break;
      // `contains: ""` is ask.ts's presence idiom; numbers count as present
      case 'contains': if (!present || !any(x => String(x).toLowerCase().includes(String(a).toLowerCase()))) return false; break;
      default: throw new Error(`mq-eval: op '${op}'`);
    }
  }
  return true;
}
