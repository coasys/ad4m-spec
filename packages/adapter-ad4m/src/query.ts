/**
 * query.ts — the pattern's SemNode tree (as a plain `PatternAst`) plus the
 * envelope → the `{ className | classNames, queryJson }` a
 * `perspective.modelQuery` (or `perspective.subscribe`) call takes.
 *
 * Translation table (spec pattern → `ModelQueryJson`):
 *
 *   root symbol TASK            -> className 'Task'    (`A|B` -> classNames)
 *   FIELD = v                   -> where.FIELD : v        (equality)
 *   FIELD = {a,b}               -> where.FIELD : [a,b]    (IN)
 *   FIELD != v / set            -> where.FIELD : {not: v|[..]}
 *   bare FIELD child            -> relation: {some:{}} /
 *                                  scalar:   {contains:''}  (child present)
 *   ~(.*,FIELD)                 -> where.FIELD : {none:{}}   (child absent)
 *   FIELD | FIELD at field level -> where.OR : [..]
 *   FIELD/(<children>)          -> where.FIELD : {some: <inner where>}   (relation)
 *   FIELD{by:$self|by:"did"}    -> where.FIELD : {author: <did>}
 *   /TASK{by:"did"}             -> where.author : <did>   (instance rule: root author)
 *   /TASK{at<"T">}              -> where.createdAt : {lt:"T"}   (root only)
 *   <c:FIELD>                   -> FIELD required + capture plan
 *   *<c:FIELD>  ((<c:F>|.)*)    -> capture plan only (FIELD optional)
 *   FIELD~"s"                  -> where.FIELD : {contains: "s"}  (case-insensitive)
 *   FIELD<|<=|>|>= v           -> where.FIELD : {lt|lte|gt|gte: v}
 *   ORDER (several)            -> order : [[prop,'ASC'|'DESC'],...]
 *   LIMIT/OFFSET/COUNT         -> limit/offset/count
 *   FOR <cap> (ORDER,LIMIT,..) -> per-capture clip on the capture's link rows
 *
 * Everything else — `#` counts, `level`/`at` field provenance, `!`
 * symbol negation, `%` walks, `|/`/`?`/`+` outside the star-capture
 * idiom, captures under OR/NOT/nesting — is a `REFUSAL not-supported`
 * with a precise WHAT. Nothing is dropped silently.
 */

import {
  type Tree, type TreeValue, child, get, refusal, S,
} from '@ad4m-spec/core';
import {
  parsePattern, patternToAst, captureNames, type SemTable,
  scanUnsupported, splitValueTests, parseEnvelope,
  type PatternAst, type ProvTest,
} from '@ad4m-spec/ceptr-binding';
import { type ShapeCatalog, type ShapeEntry, type FieldMeta } from './shapes.js';

// ---- the ModelQuery JSON wire shape (subset — see port.ts header) ----

export type WhereOpValue = TreeValue | TreeValue[];
/** WhereOps (rust model_query types.rs L28-65): `lt/lte/gt/gte` are f64
 *  on the wire — a string operand never deserializes to Ops, it falls
 *  to SubClause and matches nothing; `between` is a `[f64,f64]` pair. */
export interface WhereOps {
  eq?: WhereOpValue;
  not?: WhereOpValue;
  in?: TreeValue[];
  lt?: number; lte?: number; gt?: number; gte?: number;
  between?: [number, number];
  contains?: TreeValue;
  author?: string | string[] | { not?: string | string[]; contains?: string };
  some?: WhereClause;
  none?: WhereClause;
}
export type FieldCondition = WhereOpValue | WhereOps;
export interface WhereClause {
  [prop: string]: FieldCondition | WhereClause[] | WhereClause | string | string[] | undefined;
  OR?: WhereClause[];
  AND?: WhereClause[];
  NOT?: WhereClause;
  author?: string | string[];
  producedByFlow?: string;
}

export interface ModelQueryJson {
  where?: WhereClause;
  order?: [string, 'ASC' | 'DESC'][];
  limit?: number;
  offset?: number;
  count?: boolean;
  links?: string[];
  [extra: string]: unknown;
}

// ---- the capture plan ----

/** How one MATCH-capture child is built from a row's `__links`. */
export interface CapturePlan {
  /** Capture name as written in the pattern (case preserved). */
  name: string;
  kind: 'fields' | 'author';
  /** Property names whose link rows feed this capture. */
  props: string[];
  /** Field symbols, for the emitted children. */
  symbols: string[];
  /** Restrict captured links to this author (`by:` inside the capture). */
  authorFilter?: string;
  /** Restrict captured links to these decoded values (`<c:F=v>`). */
  valuesFilter?: { values: TreeValue[]; negated: boolean };
  /** `FOR <name> (ORDER…, LIMIT, OFFSET)` — clips this capture's rows. */
  clip?: {
    orderKey?: 'created' | 'updated';
    descending: boolean;
    limit?: number;
    offset?: number;
  };
}

export interface TranslatedQuery {
  /** One class name, or several for a `A|B` union query. */
  classNames: string[];
  query: ModelQueryJson;
  captures: CapturePlan[];
}

interface Ctx {
  agent: string;
  catalog: ShapeCatalog;
  /** Shapes the current where-fragment resolves fields against. */
  shapes: ShapeEntry[];
  /** Inside a nested (relation) pattern — captures cannot live there. */
  depth: number;
}

type Res<T> = { ok: true; value: T } | { ok: false; refusal: Tree };
const ok = <T>(v: T): Res<T> => ({ ok: true, value: v });
const bad = (tree: Tree): Res<never> => ({ ok: false, refusal: tree });
const notSupported = (what: string, msg?: string): Res<never> =>
  bad(refusal('not-supported', what, msg));
const invalid = (what: string, msg?: string): Res<never> =>
  bad(refusal('invalid', what, msg));

// ---- field resolution ----

function resolveField(ctx: Ctx, symbol: string): FieldMeta | undefined {
  for (const m of ctx.shapes) {
    const f = m.fields.get(symbol);
    if (f) return f;
  }
  return undefined;
}

interface ProvOut {
  author?: string;
  authorCapture?: string;
  timeCmp?: { op: 'lt' | 'lte' | 'gt' | 'gte'; time: string };
}

function provOut(prov: ProvTest[], ctx: Ctx, atRoot: boolean): Res<ProvOut> {
  const out: ProvOut = {};
  for (const p of prov) {
    if (p.kind === 'by') {
      const by = p.by;
      if (by.type === 'self') out.author = ctx.agent;
      else if (by.type === 'did') out.author = by.did;
      else if (by.type === 'capture') out.authorCapture = by.name;
      else return notSupported('PATTERN/@', 'role provenance has no ModelQuery mapping');
    } else if (p.kind === 'levelMin') {
      return notSupported('PATTERN/level', 'provenance levels have no ModelQuery mapping');
    } else {
      if (!atRoot) {
        return notSupported('PATTERN/at', 'per-statement time tests have no ModelQuery mapping');
      }
      const op = ({ '<': 'lt', '<=': 'lte', '>': 'gt', '>=': 'gte' } as
        Record<string, 'lt' | 'lte' | 'gt' | 'gte'>)[p.op] ?? 'lt';
      out.timeCmp = { op, time: p.time };
    }
  }
  return ok(out);
}

// ---- item translation ----

interface ItemOut {
  where?: WhereClause;
  capture?: CapturePlan;
  /** Several captures under one `*` idiom. */
  captures?: CapturePlan[];
}

/** "the field is present" — the executor's only scalar presence form is
 *  a value operator that requires the link's triple and matches every
 *  value: `CONTAINS(v, "")` (filtering.rs — `contains` fails closed on
 *  the `Null` an absent property hydrates to). `some`/`none` are
 *  relation quantifiers only — on a scalar they are declined and the
 *  post-hydration filter then holds no row. */
function presenceOps(meta: FieldMeta): WhereOps {
  return meta.kind === 'relation' ? { some: {} } : { contains: '' };
}

/** One child-pattern element → a where-fragment and/or a capture plan entry. */
function itemOut(ast: PatternAst, ctx: Ctx): Res<ItemOut | undefined> {
  switch (ast.kind) {
    case 'any':
      if (ast.prov.length > 0) return notSupported('PATTERN/.', '`.{...}` has no ModelQuery mapping');
      return ok(undefined);

    case 'symbol': {
      if (ast.negated) {
        return notSupported('PATTERN/!', 'symbol negation (`!FIELD`) has no ModelQuery mapping');
      }
      const p = provOut(ast.prov, ctx, false);
      if (!p.ok) return p;
      if (p.value.authorCapture !== undefined) {
        return notSupported('PATTERN/by', 'field-level `by:<capture>` has no ModelQuery mapping');
      }
      if (ast.symbols.length > 1) {
        // {A,B} — a child whose symbol is any of the set
        const branches: WhereClause[] = [];
        for (const sym of ast.symbols) {
          const meta = resolveField(ctx, sym);
          if (meta === undefined) return invalid(`PATTERN/${sym}`, `no such field`);
          branches.push({ [meta.name]: presenceOps(meta) });
        }
        return ok({ where: { OR: branches } });
      }
      const meta = resolveField(ctx, ast.symbols[0]);
      if (meta === undefined) return invalid(`PATTERN/${ast.symbols[0]}`, `no such field`);
      if (ast.of !== undefined) {
        if (meta.kind !== 'relation') {
          return invalid('PATTERN', `field '${meta.name}' is not a relation`);
        }
        let innerShapes = ctx.shapes;
        if (meta.target !== undefined) {
          const target = ctx.catalog.get(meta.target.toUpperCase());
          if (target === undefined) {
            // the executor would resolve inner names against the linked
            // instance's shape; without that shape in the catalog the
            // adapter cannot check them — refuse rather than guess
            return invalid(`PATTERN/${meta.name}`,
              `relation target shape '${meta.target}' is not registered`);
          }
          innerShapes = [target];
        }
        const inner = childrenWhere(ast.of, { ...ctx, shapes: innerShapes, depth: ctx.depth + 1 });
        if (!inner.ok) return inner;
        const ops: WhereOps = { some: inner.value };
        if (p.value.author !== undefined) ops.author = p.value.author;
        return ok({ where: { [meta.name]: ops } });
      }
      const ops: WhereOps = presenceOps(meta);
      if (p.value.author !== undefined) ops.author = p.value.author;
      return ok({ where: { [meta.name]: ops } });
    }

    case 'value': {
      const meta = resolveField(ctx, ast.field);
      if (meta === undefined) return invalid(`PATTERN/${ast.field}`, `no such field`);
      const p = provOut(ast.prov, ctx, false);
      if (!p.ok) return p;
      if (p.value.authorCapture !== undefined) {
        return notSupported('PATTERN/by', 'field-level `by:<capture>` has no ModelQuery mapping');
      }
      const single = ast.values.length === 1 ? ast.values[0] : ast.values;
      if (p.value.author === undefined) {
        return ok({ where: { [meta.name]: ast.negated ? { not: single } : single } });
      }
      const ops: WhereOps = { author: p.value.author };
      if (ast.negated) ops.not = single;
      else if (ast.values.length === 1) ops.eq = ast.values[0];
      else {
        // a set + author: OR of eq+author per value
        return ok({
          where: {
            OR: ast.values.map(v => ({ [meta.name]: { eq: v, author: p.value.author! } })),
          },
        });
      }
      return ok({ where: { [meta.name]: ops } });
    }

    case 'not': {
      const caps: CapturePlan[] = [];
      const inner = itemsWhere(ast.of, { ...ctx, depth: ctx.depth }, caps);
      if (!inner.ok) return inner;
      if (caps.length > 0) {
        return notSupported('PATTERN/CAPTURE', 'captures under `~` have no ModelQuery mapping');
      }
      return ok({ where: { NOT: inner.value } });
    }

    case 'or': {
      const branches: WhereClause[] = [];
      for (const b of ast.branches) {
        const caps: CapturePlan[] = [];
        const r = itemsWhere(b, ctx, caps);
        if (!r.ok) return r;
        if (caps.length > 0) {
          return notSupported('PATTERN/CAPTURE', 'captures under `|` have no ModelQuery mapping');
        }
        branches.push(r.value);
      }
      return ok({ where: { OR: branches } });
    }

    case 'group': {
      if (ctx.depth > 0) {
        return notSupported('PATTERN/CAPTURE', 'captures under a nested pattern have no ModelQuery mapping');
      }
      return groupOut(ast, ctx);
    }

    case 'repeat': {
      if (ast.op === '*' && ast.of.kind === 'any') return ok(undefined);
      // the `*<c:X>` idiom normalizes to `(<c:X>|.)*` (+ more groups allowed).
      // ceptr nests a multi-branch alternation left-deep — `a|b|c` parses as
      // `or{or{a,b},c}` — so the idiom's branches are flattened first: every
      // leaf of the `or` tree must be a capture group or `.`.
      if (ast.op === '*' && ast.of.kind === 'or') {
        const leaves: PatternAst[] = [];
        const stack: PatternAst[] = [ast.of];
        while (stack.length) {
          const node = stack.pop()!;
          if (node.kind === 'or') stack.push(...node.branches);
          else leaves.push(node);
        }
        const plans: CapturePlan[] = [];
        const wheres: WhereClause = {};
        for (const b of leaves) {
          if (b.kind === 'any') continue;
          if (b.kind !== 'group') return notSupported('PATTERN/*', 'a `*` other than the `*<c:X>` idiom has no ModelQuery mapping');
          const r = groupOut(b, ctx);
          if (!r.ok) return r;
          if (r.value?.capture) plans.push(r.value.capture);
          // a `*<c:X>` capture is optional — the {some:{}} a bare capture
          // writes must NOT land in the where
        }
        return ok({ captures: plans, where: Object.keys(wheres).length > 0 ? wheres : undefined });
      }
      return notSupported(`PATTERN/${ast.op}`, `repetition '${ast.op}' has no ModelQuery mapping`);
    }

    case 'walk':
      return notSupported('PATTERN/%', 'descendant walks have no ModelQuery mapping');
    case 'descend':
      return notSupported('PATTERN//', 'descend-at-depth has no ModelQuery mapping');
    default:
      return notSupported(`PATTERN/${(ast as { symbol?: string }).symbol ?? ast.kind}`,
        'pattern element has no ModelQuery mapping');
  }
}

/** `<name:inner>` → a capture plan entry + (for a bare capture) a where. */
function groupOut(ast: Extract<PatternAst, { kind: 'group' }>, ctx: Ctx): Res<ItemOut> {
  const inner = ast.of;
  const plan = (props: FieldMeta[], extra?: Partial<CapturePlan>): CapturePlan => ({
    name: ast.capture, kind: 'fields',
    props: props.map(m => m.name), symbols: props.map(m => m.symbol),
    ...extra,
  });

  // <c:FIELD>, <c:FIELD{by:..}>, <c:FIELD=v>, <c:FIELD!={..}>
  if (inner.kind === 'symbol' || inner.kind === 'value') {
    const fieldSym = inner.kind === 'symbol' ? inner.symbols[0] : inner.field;
    if (inner.kind === 'symbol' && inner.negated) {
      return notSupported('PATTERN/!', 'symbol negation inside a capture has no ModelQuery mapping');
    }
    if (inner.kind === 'symbol' && inner.symbols.length > 1) {
      return notSupported(`PATTERN/${ast.capture}`, 'a symbol set inside a capture has no ModelQuery mapping');
    }
    if (inner.kind === 'symbol' && inner.of !== undefined) {
      return notSupported(`PATTERN/${ast.capture}`, 'a nested instance inside a capture has no ModelQuery mapping');
    }
    const meta = resolveField(ctx, fieldSym);
    if (meta === undefined) return invalid(`PATTERN/${fieldSym}`, `no such field`);
    const p = provOut(inner.prov, ctx, false);
    if (!p.ok) return p;
    if (p.value.authorCapture !== undefined) {
      return notSupported('PATTERN/by', 'field-level `by:<capture>` has no ModelQuery mapping');
    }
    const cp = plan([meta], {
      authorFilter: p.value.author,
      ...(inner.kind === 'value' ? { valuesFilter: { values: inner.values, negated: inner.negated } } : {}),
    });
    if (inner.kind === 'symbol') {
      const ops: WhereOps = presenceOps(meta);
      if (p.value.author !== undefined) ops.author = p.value.author;
      return ok({ capture: cp, where: { [meta.name]: ops } });
    }
    // a value capture's test implies presence — a `some` beside it would
    // be declined on the executor (a quantifier may share ops with
    // `author` only); `{eq:v}`/`{not:v}` on their own already require a
    // matching link.
    const single = inner.values.length === 1 ? inner.values[0] : inner.values;
    if (inner.negated) return ok({ capture: cp, where: { [meta.name]: { not: single, ...(p.value.author !== undefined ? { author: p.value.author } : {}) } } });
    if (inner.values.length === 1) return ok({ capture: cp, where: { [meta.name]: { eq: single, ...(p.value.author !== undefined ? { author: p.value.author } : {}) } } });
    return ok({
      capture: cp,
      where: { OR: inner.values.map(v => ({ [meta.name]: { eq: v, ...(p.value.author !== undefined ? { author: p.value.author } : {}) } })) },
    });
  }

  // <c:(A|B)> — a capture over a union of fields
  if (inner.kind === 'or' && inner.branches.every(b => b.kind === 'symbol' && !b.negated && b.symbols.length === 1 && b.of === undefined)) {
    const metas: FieldMeta[] = [];
    for (const b of inner.branches) {
      const s = (b as Extract<PatternAst, { kind: 'symbol' }>).symbols[0];
      const m = resolveField(ctx, s);
      if (m === undefined) return invalid(`PATTERN/${s}`, `no such field`);
      metas.push(m);
    }
    return ok({
      capture: plan(metas),
      where: { OR: metas.map(m => ({ [m.name]: presenceOps(m) })) },
    });
  }

  return notSupported(`PATTERN/${ast.capture}`, 'this capture form has no ModelQuery mapping');
}

// ---- where assembly ----

/** Merge item output into a clause: OR/AND append, repeated keys fold to AND. */
function mergeWhere(dst: WhereClause, src: WhereClause): void {
  for (const [k, v] of Object.entries(src)) {
    if (v === undefined) continue;
    if (k === 'AND') {
      const list = (dst.AND ??= [] as WhereClause[]) as WhereClause[];
      (v as WhereClause[]).forEach(b => list.push(b));
      continue;
    }
    if (k === 'OR') {
      // two `|` groups in one pattern are a conjunction of disjunctions,
      // `(A|B),(C|D)` — folding the second group's branches into the
      // first `OR` would answer A|B|C|D. Once an OR is set, each next
      // group goes into AND as its own clause.
      if (dst.OR === undefined) dst.OR = v as WhereClause[];
      else (dst.AND ??= []).push({ OR: v } as WhereClause);
      continue;
    }
    if (k === 'NOT') {
      if (dst.NOT === undefined) dst.NOT = v as WhereClause;
      else {
        (dst.AND ??= []).push({ NOT: dst.NOT } as WhereClause, { NOT: v } as WhereClause);
        delete dst.NOT;
      }
      continue;
    }
    if (dst[k] === undefined) dst[k] = v as FieldCondition;
    else {
      const prev = dst[k];
      delete dst[k];
      (dst.AND ??= []).push({ [k]: prev } as WhereClause, { [k]: v } as WhereClause);
    }
  }
}

/** A child element (or the whole `of:` subtree) → one where-clause.
 *  Captures found here are collected into `captures` (top level only). */
function itemsWhere(
  ast: PatternAst, ctx: Ctx, captures?: CapturePlan[],
): Res<WhereClause> {
  const where: WhereClause = {};
  const items = ast.kind === 'sequence' ? ast.items : [ast];
  for (const item of items) {
    const r = itemOut(item, ctx);
    if (!r.ok) return r;
    const o = r.value;
    if (o === undefined) continue;
    if (o.capture) captures?.push(o.capture);
    if (o.captures) captures?.push(...o.captures);
    if (o.where) mergeWhere(where, o.where);
  }
  return ok(where);
}

/** childrenWhere for nested (relation) inner patterns — captures refused inside. */
function childrenWhere(ast: PatternAst, ctx: Ctx): Res<WhereClause> {
  return itemsWhere(ast, ctx);
}

// ---- the root ----

/** The root branches a pattern starts with: one per `|` alternative, or the
 *  single root itself. A leading descend unwraps to its inner node —
 *  `/A` and `//A` start at the same symbol. */
function rootBranches(ast: PatternAst): PatternAst[] {
  // top level: symbol | value | descend | or — descend wraps a level deeper
  if (ast.kind === 'descend') return rootBranches(ast.of);
  if (ast.kind === 'or') {
    const parts: PatternAst[] = [];
    for (const b of ast.branches) parts.push(...rootBranches(b));
    return parts;
  }
  return [ast];
}

// ---- the envelope ----
//
// The grammar itself (ORDER/LIMIT/OFFSET/COUNT/FOR + the refusal texts)
// is `parseEnvelope` in ceptr-binding — shared with the evaluators.
// What follows maps the parsed form onto the wire: capture keys become
// property names, FOR clips land on their capture plans.

interface ParsedEnv {
  orders: [string, 'ASC' | 'DESC'][];
  limit?: number;
  offset?: number;
  count: boolean;
}

function parseEnv(env: Tree | undefined, capNames: string[], plans: CapturePlan[]): Res<ParsedEnv> {
  const parsed = parseEnvelope(env, capNames);
  if ('symbol' in parsed) return bad(parsed);
  const out: ParsedEnv = { orders: [], count: parsed.count };
  if (parsed.limit !== undefined) out.limit = parsed.limit;
  if (parsed.offset !== undefined) out.offset = parsed.offset;
  for (const o of parsed.orders) {
    let prop: string;
    if (o.key === 'created') prop = 'createdAt';
    else if (o.key === 'updated') prop = 'updatedAt';
    else {
      const plan = plans.find(p => p.name === o.key);
      if (plan === undefined || plan.kind !== 'fields' || plan.props.length !== 1) {
        return invalid('ENVELOPE/ORDER/KEY', `no single field behind capture '${o.key}'`);
      }
      prop = plan.props[0];
    }
    out.orders.push([prop, o.descending ? 'DESC' : 'ASC']);
  }
  for (const [capName, clip] of parsed.forClips) {
    const plan = plans.find(p => p.name === capName);
    if (plan !== undefined) plan.clip = clip;
  }
  return ok(out);
}

// ---- entry ----

export function patternToModelQuery(
  sem: SemTable,
  catalog: ShapeCatalog,
  pattern: string,
  env: Tree | undefined,
  opts: { agent: string },
): Res<TranslatedQuery> {
  // `F~"s"`, `F<v` etc. are split off the top-level children group —
  // ceptr-js cannot parse them — and land in the where as contains /
  // range ops. Nested occurrences stay in the text and are refused
  // by the unsupported scan.
  const { pattern: stripped, tests } = splitValueTests(pattern);
  const unsup = scanUnsupported(stripped);
  if (unsup !== null) {
    return notSupported(`PATTERN/${unsup}`, `pattern feature '${unsup}' not run here`);
  }

  let ast: PatternAst;
  try {
    ast = patternToAst(sem, parsePattern(sem, stripped));
  } catch (e) {
    return invalid('PATTERN', (e as Error).message);
  }

  // root: the instance symbol(s) — one class or a `A|B` union; a `value`
  // root (`/S="addr"`, `/S={"a","b"}`, or a union of them) tests the
  // instance's own address and lands in `where.id`.
  const branches = rootBranches(ast);
  const roots: Extract<PatternAst, { kind: 'symbol' }>[] = [];
  const idClauses: { values: TreeValue[]; negated: boolean }[] = [];
  const rootEntries: ShapeEntry[] = [];
  for (const b of branches) {
    if (b.kind === 'symbol' && !b.negated) {
      roots.push(b);
      const entry = catalog.get(b.symbols[0]);
      if (entry === undefined) return invalid('PATTERN', `unknown shape '${b.symbols[0]}'`);
      rootEntries.push(entry);
    } else if (b.kind === 'value') {
      const entry = catalog.get(b.field);
      if (entry === undefined) return invalid('PATTERN', `unknown shape '${b.field}'`);
      rootEntries.push(entry);
      idClauses.push({ values: b.values, negated: b.negated });
    } else {
      return invalid('PATTERN', 'an instance pattern must start at a shape symbol');
    }
  }
  if (roots.length > 0 && idClauses.length > 0) {
    return notSupported('PATTERN/OR',
      'mixing value roots and symbol branches in a union has no ModelQuery mapping');
  }
  const shapes = rootEntries;
  if (idClauses.length > 0 && idClauses.some(c => c.negated) && idClauses.length > 1) {
    return notSupported('PATTERN/OR', 'a negated value root inside a union has no ModelQuery mapping');
  }

  // union: every symbol branch must be bare — a per-class condition or
  // provenance cannot go into one shared where
  if (roots.length > 1) {
    for (const sym of roots) {
      if (sym.symbols.length > 1 || sym.of !== undefined || sym.prov.length > 0) {
        return notSupported('PATTERN/OR', 'a `|` branch with conditions has no ModelQuery mapping');
      }
    }
  }

  const captures: CapturePlan[] = [];
  const ctx: Ctx = { agent: opts.agent, catalog, shapes, depth: 0 };
  const where: WhereClause = {};

  // root provenance (instance rule): by: -> where.author / author capture,
  // at<"T"> -> where.createdAt comparison (root only)
  for (const r of roots) {
    const sym = r as Extract<PatternAst, { kind: 'symbol' }>;
    const p = provOut(sym.prov, ctx, true);
    if (!p.ok) return p;
    if (p.value.author !== undefined) where.author = p.value.author;
    if (p.value.authorCapture !== undefined) {
      captures.push({
        name: p.value.authorCapture, kind: 'author', props: [], symbols: [],
      });
    }
    const tc = p.value.timeCmp;
    if (tc !== undefined) {
      // the executor's lt/lte/gt/gte are f64; `createdAt` hydrates to an
      // RFC 3339 string and `to_f64` reaches it — so an `at` test is an
      // epoch-ms range on the hydrated timestamp.
      const ms = Date.parse(tc.time);
      if (Number.isNaN(ms)) {
        return invalid('PATTERN/at', `at<"${tc.time}"> is not an RFC 3339 timestamp`);
      }
      where.createdAt = { [tc.op]: ms };
    }
  }

  // root children → where + capture plan (union roots are bare, so at most
  // one branch carries children — resolve its fields on its own shape)
  for (let i = 0; i < roots.length; i++) {
    const sym = roots[i] as Extract<PatternAst, { kind: 'symbol' }>;
    if (sym.of !== undefined) {
      const w = itemsWhere(sym.of, { ...ctx, shapes: [shapes[i]] }, captures);
      if (!w.ok) return w;
      mergeWhere(where, w.value);
    }
  }

  // extracted value tests → where ops (~ = contains, </<=/>/>= = ranges)
  const TEST_OP: Record<string, 'contains' | 'lt' | 'lte' | 'gt' | 'gte'> = {
    '~': 'contains', '<': 'lt', '<=': 'lte', '>': 'gt', '>=': 'gte',
  };
  for (const test of tests) {
    const meta = resolveField(ctx, test.field);
    if (meta === undefined) return invalid(`PATTERN/${test.field}`, 'no such field');
    // lt/lte/gt/gte are f64 on the wire and `some`-style quantifiers the
    // only ops a relation takes — a value test on a relation, or a
    // non-numeric range operand, would deserialize to nothing the store
    // can answer and return silence. Refuse instead.
    if (meta.kind === 'relation') {
      return notSupported(`PATTERN/${test.op}`,
        `a '${test.op}' test on relation '${meta.name}' has no ModelQuery mapping`);
    }
    if (test.op === '~') {
      if (typeof test.value !== 'string') {
        return notSupported('PATTERN/~', `a '~' test needs a string operand, got ${JSON.stringify(test.value)}`);
      }
    } else if (typeof test.value !== 'number') {
      return notSupported(`PATTERN/${test.op}`,
        `a '${test.op}' range needs a numeric operand — string/time ranges have no ModelQuery form`);
    }
    mergeWhere(where, { [meta.name]: { [TEST_OP[test.op]]: test.value } });
  }

  // root value tests → where.id (instance addresses are unique across
  // classes, so a union of value roots is one `in:` set)
  if (idClauses.length > 0) {
    const c = idClauses[0];
    if (c.negated) {
      mergeWhere(where, { id: { not: c.values.length === 1 ? c.values[0] : c.values } });
    } else {
      const values = idClauses.flatMap(x => x.values);
      mergeWhere(where, { id: values.length === 1 ? values[0] : { in: values } });
    }
  }

  const envRes = parseEnv(env, captureNames(stripped), captures);
  if (!envRes.ok) return envRes;

  const query: ModelQueryJson = {};
  if (Object.keys(where).length > 0) query.where = where;
  const orders = envRes.value.orders;
  if (orders.length === 1 && orders[0][0] === 'updatedAt') {
    // a single `updatedAt` key sorts in the store — by MIN(?timestamp),
    // the EARLIEST statement — which is not what `ORDER updated` means.
    // A second key makes the order non-pushable; the executor then sorts
    // hydrated rows where `updatedAt` is the LATEST statement time —
    // the honest spec meaning (model_query/query.rs order_fully_pushable
    // vs sort_instances).
    query.order = [['updatedAt', orders[0][1]], ['id', 'ASC']];
  } else if (orders.length > 0) {
    query.order = orders;
  }
  if (envRes.value.limit !== undefined) query.limit = envRes.value.limit;
  if (envRes.value.offset !== undefined) query.offset = envRes.value.offset;
  if (envRes.value.count) query.count = true;
  const linkProps = [...new Set(captures.flatMap(c => c.props))];
  if (linkProps.length > 0) query.links = linkProps;

  return ok({
    classNames: shapes.map(m => m.wireName),
    query,
    captures,
  });
}
