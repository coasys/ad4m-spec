/**
 * plan.ts — EMIT op trees → a PerspectiveDiff, validated against a
 * shadow of the pool (all-or-nothing, as in memory-scope).
 *
 *   CREATE ( SHAPE <def children> )  -> one def link
 *   CREATE ( SHAPE "Name", FIELDS.. ) -> type link + field links
 *   UPDATE ( INSTANCE a, SET.., ADD.., REMOVE.. )
 *      SET   F=v  -> remove emitter's own <a,pred> links, add the new one
 *      ADD   F=v  -> add a link
 *      REMOVE F[=v] -> remove emitter's own <a,pred[,=v]> links
 *   DELETE ( INSTANCE a )            -> remove every link source=a
 *
 * The per-author rules are the spec's (a REMOVE only ever touches the
 * emitter's own statements — spec 8.17). What is NOT here: flows
 * (PROPOSE/ACCEPT/REJECT/RUN/FLOW — refused not-supported; a link
 * encoding for fold state is future work) and field children (a link
 * target is one value — a nested statement has no link form).
 *
 * The REMOVE/SET semantics adapter-ad4m inherits from the executor
 * (scalar REMOVE F=v refused, REMOVE F => clear) do NOT apply here:
 * conditional removal of one's own link is just a diff removal, and
 * clearing a field removes only the emitter's links.
 */

import {
  type Tree, type TreeValue,
  get, refusal, cloneTree, S, SD, symbolName,
} from '@ad4m-spec/core';
import {
  entryFromDef, shapeDefToShapeJson, encodeLiteral, decodeLiteral, localName,
  ORDER_SUFFIX, type ShapeJson, type ShapeEntry,
} from '@ad4m-spec/adapter-ad4m';
import { LinkPool, linkKey, SHAPE_DEF_PREDICATE, TYPE_PREDICATE } from './pool.js';
import type { LinkExpression, LinkProof, PerspectiveDiff } from './link-language.js';

type Res<T> = { ok: true; value: T } | { ok: false, refusal: Tree };
const ok = <T>(v: T): Res<T> => ({ ok: true, value: v });
const bad = (t: Tree): Res<never> => ({ ok: false, refusal: t });

const KNOWN_UNIMPLEMENTED_OPS = new Set(['JOIN', 'LEAVE', 'PUBLISH']);
const DEFINITION_SYMBOLS: Set<string> = new Set([SD.SHAPE, SD.FLOW, SD.VIEW, SD.SOCIAL_DNA]);
const FLOW_OPS = new Set(['PROPOSE', 'ACCEPT', 'REJECT', 'INVOKE']);

/** `sign` may be absent — then links go out with an empty proof object
 *  (unsigned, honestly: the link language itself decides whether to
 *  accept them — the bootstrap languages do). */
export type SignFn = (link: {
  author: string; timestamp: string;
  data: { source: string; target: string; predicate?: string };
}) => LinkProof | undefined | Promise<LinkProof | undefined>;

export interface PlanCtx {
  /** A mutable overlay of the pool's link set — mutate it, diff it back. */
  shadow: Map<string, LinkExpression>;
  /** Shapes installed by this EMIT itself, consulted before the pool's. */
  shapesShadow: Map<string, { entry: ShapeEntry; json: ShapeJson; def: Tree }>;
  pool: LinkPool;
  emitter: string;
  now: string;
  sign?: SignFn;
  nextAddr: () => string;
  ids: string[];
}

/** Links of one source on the shadow overlay. */
function shadowLinksOf(shadow: Map<string, LinkExpression>, source: string): LinkExpression[] {
  const out: LinkExpression[] = [];
  for (const l of shadow.values()) if (l.data.source === source) out.push(l);
  return out;
}

function makeLink(ctx: PlanCtx, source: string, predicate: string, target: string): LinkExpression {
  return {
    author: ctx.emitter,
    timestamp: ctx.now,
    data: { source, predicate, target },
    proof: {},
  };
}

/** Attach the link's proof from `sign` (empty proof when absent). */
async function signLink(ctx: PlanCtx, l: LinkExpression): Promise<LinkExpression> {
  if (ctx.sign === undefined) return l;
  const proof = await ctx.sign({ author: l.author, timestamp: l.timestamp, data: l.data });
  return { ...l, proof: proof ?? {} };
}

function addLink(ctx: PlanCtx, l: LinkExpression): void {
  ctx.shadow.set(linkKey(l), l);
}

function removeLink(ctx: PlanCtx, l: LinkExpression): void {
  ctx.shadow.delete(linkKey(l));
}

/** The shape record a type-link target points at, shadow-first. */
function shapeOfTarget(ctx: PlanCtx, classTarget: string): { entry: ShapeEntry; json: ShapeJson; def: Tree } | undefined {
  const local = localName(classTarget);
  for (const rec of ctx.shapesShadow.values()) {
    if (rec.json.target_class === classTarget || rec.entry.wireName === local
      || rec.entry.name === local) return rec;
  }
  return ctx.pool.shapeOf(classTarget);
}

function shapeRecord(ctx: PlanCtx, entry: ShapeEntry): { entry: ShapeEntry; json: ShapeJson; def: Tree } | undefined {
  return ctx.shapesShadow.get(entry.symbol) ?? ctx.pool.shapes.get(entry.symbol);
}

function fieldIriOf(rec: { json: ShapeJson }, metaName: string, namespace: string): string {
  const prop = (rec.json.properties ?? []).find(p => p.name === metaName);
  return prop?.path ?? `${namespace}${metaName}`;
}

// ---- ops ----

function fieldTypeBad(meta: { symbol: string; type?: string }, node: Tree): Tree | undefined {
  const v = node.value;
  if (v === undefined || v === null) return undefined;
  const t = meta.type;
  const badType =
    ((t === 'string' || t === 'address') && typeof v !== 'string')
    || ((t === 'integer' || t === 'float') && typeof v !== 'number')
    || (t === 'boolean' && typeof v !== 'boolean');
  return badType ? refusal('invalid', `FIELD/${meta.symbol}`, `${meta.type} expected`) : undefined;
}

/** A field node's link target: relations and 'address'-typed properties
 *  keep the raw IRI, everything else is a `literal:*`. */
function encodeFieldTarget(meta: { kind: string; type?: string }, v: TreeValue): string {
  if (meta.kind === 'relation' || meta.type === 'address') {
    return v === undefined || v === null ? 'literal:json:null' : String(v);
  }
  return encodeLiteral(v ?? null);
}

/** Does `link`'s target equal spec value `v`? */
function targetEquals(meta: { kind: string; type?: string }, link: LinkExpression, v: TreeValue): boolean {
  return LinkPool.decodeFieldTarget(meta, link.data.target) === v;
}

async function createOp(ctx: PlanCtx, op: Tree): Promise<Tree | undefined> {
  const first = op.children?.[0];
  if (first === undefined) return refusal('invalid', 'CREATE', 'CREATE needs a SHAPE child');
  if (first.symbol === SD.FLOW || first.symbol === SD.RUN || first.symbol === 'OPERATION') {
    return refusal('not-supported', `EMIT/CREATE/${first.symbol}`,
      'no flow encoding for link languages yet');
  }
  if (DEFINITION_SYMBOLS.has(first.symbol) && first.symbol !== SD.SHAPE) {
    return refusal('not-supported', `EMIT/CREATE/${first.symbol}`);
  }
  if (first.symbol !== SD.SHAPE) {
    return refusal('invalid', 'CREATE', `unexpected child ${first.symbol}`);
  }
  if ((first.children ?? []).length > 0) return installShape(ctx, first);
  return createInstance(ctx, op, first);
}

async function installShape(ctx: PlanCtx, def: Tree): Promise<Tree | undefined> {
  const entry = entryFromDef(def);
  if (!('fields' in entry)) return entry; // a REFUSAL tree
  if (ctx.pool.shapes.has(entry.symbol) || ctx.shapesShadow.has(entry.symbol)) {
    return refusal('already-exists', 'CREATE/SHAPE', `shape '${entry.name}' already installed`);
  }
  const json = shapeDefToShapeJson(def, ctx.pool.namespace);
  ctx.shapesShadow.set(entry.symbol, { entry, json, def: cloneTree(def) });
  // the def link: <class IRI> --spec://shape--> literal:json:<def>
  const target = `literal:json:${encodeURIComponent(JSON.stringify(def))}`;
  addLink(ctx, await signLink(ctx, makeLink(ctx, json.target_class, SHAPE_DEF_PREDICATE, target)));
  return undefined;
}

async function createInstance(ctx: PlanCtx, op: Tree, shapeNode: Tree): Promise<Tree | undefined> {
  if (typeof shapeNode.value !== 'string') {
    return refusal('invalid', 'CREATE/SHAPE', 'SHAPE needs a name value');
  }
  const entry = ctx.shapesShadow.get(symbolName(shapeNode.value))?.entry
    ?? ctx.pool.catalog.resolve(shapeNode.value);
  if (entry === undefined) {
    return refusal('invalid', 'CREATE/SHAPE', `unknown shape '${shapeNode.value}'`);
  }
  const rec = shapeRecord(ctx, entry)!;

  let addr: string | undefined;
  const fields: Tree[] = [];
  for (const c of op.children ?? []) {
    if (c === shapeNode) continue;
    if (c.symbol === S.ID) {
      if (typeof c.value !== 'string') return refusal('invalid', 'CREATE/ID', 'ID needs a string value');
      addr = c.value;
      continue;
    }
    const meta = entry.fields.get(c.symbol);
    if (meta === undefined) {
      return refusal('invalid', `CREATE/${c.symbol}`, `no such field on ${entry.name}`);
    }
    if ((c.children ?? []).length > 0) {
      return refusal('not-supported', `CREATE/${c.symbol}`,
        'a nested statement has no link form — one target per link');
    }
    const badType = fieldTypeBad(meta, c);
    if (badType) return badType;
    fields.push(c);
  }
  for (const req of entry.required) {
    if (!fields.some(f => f.symbol === req)) {
      return refusal('invalid', `CREATE/${req}`, `missing required field ${req}`);
    }
  }
  addr ??= ctx.nextAddr();
  // an instance exists when a type link does — same rule as the pool fold
  if (shadowLinksOf(ctx.shadow, addr).some(l => l.data.predicate === TYPE_PREDICATE)) {
    return refusal('already-exists', 'CREATE/ID', `duplicate address ${addr}`);
  }
  addLink(ctx, await signLink(ctx, makeLink(ctx, addr, TYPE_PREDICATE, rec.json.target_class)));
  for (const f of fields) {
    const meta = entry.fields.get(f.symbol)!;
    const iri = fieldIriOf(rec, meta.name, ctx.pool.namespace);
    addLink(ctx, await signLink(ctx,
      makeLink(ctx, addr, iri, encodeFieldTarget(meta, f.value ?? null))));
  }
  // ORDERED relations: the member list as the emitter wrote it
  for (const meta of entry.fields.values()) {
    if (meta.ordered !== true) continue;
    const iri = fieldIriOf(rec, meta.name, ctx.pool.namespace);
    const members = fields.filter(f => f.symbol === meta.symbol).map(f => String(f.value ?? null));
    if (members.length === 0) continue;
    addLink(ctx, await signLink(ctx, makeLink(ctx, addr, `${iri}${ORDER_SUFFIX}`,
      encodeLiteral(JSON.stringify(members)))));
  }
  ctx.ids.push(addr);
  return undefined;
}

async function updateOp(ctx: PlanCtx, op: Tree): Promise<Tree | undefined> {
  const instNode = op.children?.[0];
  if (instNode === undefined || instNode.symbol !== S.INSTANCE || typeof instNode.value !== 'string') {
    return refusal('invalid', 'UPDATE/INSTANCE', 'UPDATE needs an INSTANCE <address> child');
  }
  const addr = instNode.value;
  const existing = shadowLinksOf(ctx.shadow, addr);
  const typeLink = existing.filter(l => l.data.predicate === TYPE_PREDICATE)
    .sort((a, b) => linkKey(a) < linkKey(b) ? -1 : 1)[0];
  if (typeLink === undefined) {
    return refusal('not-found', 'UPDATE/INSTANCE', `no instance ${addr}`);
  }
  const rec = shapeOfTarget(ctx, typeLink.data.target);
  if (rec === undefined) {
    return refusal('invalid', 'UPDATE/INSTANCE', `instance of unknown shape '${typeLink.data.target}'`);
  }
  const entry = rec.entry;
  const touched = new Set<string>();

  for (const c of (op.children ?? []).slice(1)) {
    if (!([S.SET, S.ADD, S.REMOVE] as string[]).includes(c.symbol)) {
      return refusal('invalid', `UPDATE/${c.symbol}`, 'expected SET, ADD or REMOVE');
    }
    for (const f of c.children ?? []) {
      const meta = entry.fields.get(f.symbol);
      if (meta === undefined) {
        return refusal('invalid', `UPDATE/${f.symbol}`, `no such field on ${entry.name}`);
      }
      if ((f.children ?? []).length > 0 && c.symbol !== S.REMOVE) {
        return refusal('not-supported', `UPDATE/${f.symbol}`,
          'a nested statement has no link form — one target per link');
      }
      if (c.symbol !== S.REMOVE) {
        const badType = fieldTypeBad(meta, f);
        if (badType) return badType;
      }
      const iri = fieldIriOf(rec, meta.name, ctx.pool.namespace);
      // the emitter's own links of this field — the only ones it may move
      const own = existing.filter(l => l.data.predicate === iri && l.author === ctx.emitter);
      if (c.symbol === S.SET) {
        for (const l of own) { removeLink(ctx, l); existing.splice(existing.indexOf(l), 1); }
        const l = await signLink(ctx, makeLink(ctx, addr, iri, encodeFieldTarget(meta, f.value ?? null)));
        addLink(ctx, l); existing.push(l);
      } else if (c.symbol === S.ADD) {
        const l = await signLink(ctx, makeLink(ctx, addr, iri, encodeFieldTarget(meta, f.value ?? null)));
        addLink(ctx, l); existing.push(l);
      } else {
        // REMOVE F[=v]: drop the emitter's own links for the field —
        // conditionally when a value is given (links make the conditional
        // form plain: match the target).
        const gone = own.filter(l => f.value === undefined || targetEquals(meta, l, f.value));
        for (const l of gone) { removeLink(ctx, l); existing.splice(existing.indexOf(l), 1); }
      }
      touched.add(f.symbol);
    }
  }
  // required fields must still be written — by anyone
  for (const req of entry.required) {
    const meta = entry.fields.get(req)!;
    const iri = fieldIriOf(rec, meta.name, ctx.pool.namespace);
    if (!existing.some(l => l.data.predicate === iri)) {
      return refusal('invalid', `UPDATE/${req}`, `missing required field ${req}`);
    }
  }
  // ORDERED relations the emitter touched: rewrite its order statement —
  // surviving prior order first, then members the ops appended.
  for (const meta of entry.fields.values()) {
    if (meta.ordered !== true || !touched.has(meta.symbol)) continue;
    const iri = fieldIriOf(rec, meta.name, ctx.pool.namespace);
    const orderIri = `${iri}${ORDER_SUFFIX}`;
    const members = existing
      .filter(l => l.data.predicate === iri && l.author === ctx.emitter)
      .map(l => String(LinkPool.decodeFieldTarget(meta, l.data.target)));
    const prior = existing.filter(l => l.data.predicate === orderIri && l.author === ctx.emitter);
    let priorList: string[] = [];
    if (prior.length > 0) {
      try {
        const decoded = decodeLiteral(prior[0].data.target);
        if (typeof decoded === 'string') priorList = JSON.parse(decoded) as string[];
      } catch { priorList = []; }
    }
    const merged = [...priorList.filter(m => members.includes(m)),
      ...members.filter(m => !priorList.includes(m))];
    for (const l of prior) { removeLink(ctx, l); existing.splice(existing.indexOf(l), 1); }
    if (merged.length > 0) {
      const l = await signLink(ctx, makeLink(ctx, addr, orderIri, encodeLiteral(JSON.stringify(merged))));
      addLink(ctx, l); existing.push(l);
    }
  }
  return undefined;
}

function deleteOp(ctx: PlanCtx, op: Tree): Tree | undefined {
  const instNode = op.children?.[0];
  if (instNode === undefined || instNode.symbol !== S.INSTANCE || typeof instNode.value !== 'string') {
    return refusal('invalid', 'DELETE/INSTANCE', 'DELETE needs an INSTANCE <address> child');
  }
  const addr = instNode.value;
  const group = shadowLinksOf(ctx.shadow, addr);
  if (!group.some(l => l.data.predicate === TYPE_PREDICATE)) {
    return refusal('not-found', 'DELETE/INSTANCE', `no instance ${addr}`);
  }
  // every link on the source goes — including other authors' statements
  // (a diff removal carries no remover signature — the known limit of
  // the link language, not a policy of this scope)
  for (const l of group) removeLink(ctx, l);
  return undefined;
}

/**
 * EMIT children → a PerspectiveDiff over the shadow. EXPECT is peeled
 * off by the caller; BATCH flattens. `ids` collects created instance
 * addresses for the RECEIPT.
 */
export async function planEmit(
  pool: LinkPool,
  emitChildren: Tree[],
  emitter: string,
  now: string,
  sign: SignFn | undefined,
  nextAddr: () => string,
): Promise<Res<PerspectiveDiff & { ids: string[] }>> {
  const ops: Tree[] = [];
  for (const c of emitChildren) {
    if (c.symbol === S.BATCH) ops.push(...flatten(c.children ?? []));
    else if (c.symbol !== S.EXPECT && c.symbol !== S.SCOPE) ops.push(c);
  }

  // The diff is taken against this copy, not against the live pool: signing is
  // async, and a peer's link that lands meanwhile must not look removed.
  const base = pool.cloneLinks();
  const ctx: PlanCtx = {
    shadow: new Map(base),
    shapesShadow: new Map(),
    pool, emitter, now, nextAddr, ids: [],
    ...(sign !== undefined ? { sign } : {}),
  };

  for (const op of ops) {
    let r: Tree | undefined;
    switch (op.symbol) {
      case S.CREATE: r = await createOp(ctx, op); break;
      case S.UPDATE: r = await updateOp(ctx, op); break;
      case S.DELETE: r = deleteOp(ctx, op); break;
      default:
        if (FLOW_OPS.has(op.symbol) || KNOWN_UNIMPLEMENTED_OPS.has(op.symbol)) {
          r = refusal('not-supported', `EMIT/${op.symbol}`);
        } else {
          r = refusal('invalid', `EMIT/${op.symbol}`, 'unknown EMIT op');
        }
    }
    if (r !== undefined) return bad(r);
  }
  return ok({
    additions: [...ctx.shadow].filter(([k]) => !base.has(k)).map(([, l]) => l),
    removals: [...base].filter(([k]) => !ctx.shadow.has(k)).map(([, l]) => l),
    ids: ctx.ids,
  });
}

function flatten(children: Tree[]): Tree[] {
  const out: Tree[] = [];
  for (const c of children) {
    if (c.symbol === S.BATCH) out.push(...flatten(c.children ?? []));
    else if (c.symbol !== S.EXPECT && c.symbol !== S.SCOPE) out.push(c);
  }
  return out;
}
