/**
 * emit.ts — EMIT's op trees → the `mutate` op list (+ shape installs).
 *
 *   CREATE ( SHAPE <def children> )  -> an install: shapeDefToShapeJson ->
 *      registerShapes (runs BEFORE the mutate call — see GAPS.md: it does
 *      not ride the batch's all-or-nothing).
 *   CREATE ( SHAPE "Name", FIELDS.. ) -> { op:'create', class, id?, values }
 *   UPDATE ( INSTANCE a, SET.., ADD.., REMOVE.. ) -> { op:'update', class, id,
 *      set, add, remove }   — `class` resolved via `subjectClassesOf`.
 *   DELETE ( INSTANCE a )              -> { op:'delete', class, id }
 *   BATCH ( ops.. )                  -> flattened into the same op list
 *
 * Field-level mapping (spec field ↔ mutate slot):
 *   SET   F=v            -> set.F = v          (collections: set.F = [...])
 *   SET   F (no value)   -> set.F = null       (a valueless statement —
 *                                             AD4M can only clear: GAPS)
 *   ADD   F=v            -> add.F += [v]       (scalar field: set.F = v)
 *   REMOVE F=v           -> remove.F += [v]    (scalar: set.F = null —
 *                                             unconditional, see GAPS)
 *   REMOVE F             -> collection set.F = []; scalar set.F = null
 *
 * EXPECT is peeled off by the caller (it is a scope-side check, not an op).
 * PROPOSE/ACCEPT/REJECT/flows and friends -> `not-supported EMIT/<op>`.
 */

import {
  type Tree, type TreeValue, child, get, refusal, S, SD, symbolName, FIELD_TYPES,
} from '@ad4m-spec/core';
import type { ShapeCatalog, ShapeEntry, FieldMeta } from './shapes.js';
import { shapeDefToShapeJson, entryFromDef, shapeUri, orderPropName } from './shapes.js';
import type { MutateOp, ShapeJson } from './port.js';

export interface ShapeInstall {
  def: Tree;
  shape: ShapeJson;
}

/**
 * Flow work EMIT carries — runs after the mutate commit, in EMIT
 * order. `install-flow` keeps the raw def tree: `readFlowDef` +
 * SHACLFlow link building are the caller's (they need the sem table).
 */
export type FlowOp =
  | { kind: 'install-flow'; def: Tree }
  | { kind: 'install-operation'; def: Tree }
  | { kind: 'invoke'; name: string; instance: string }
  | { kind: 'create-run'; flowName: string; instance: string }
  | {
      kind: 'propose'; run: string; toState: string;
      rationale?: TreeValue; outputs?: Tree;
    }
  | { kind: 'accept'; proposal: string }
  | { kind: 'reject'; proposal: string };

export interface EmitPlan {
  installs: ShapeInstall[];
  ops: MutateOp[];
  flowOps: FlowOp[];
  /** Which op list each receipt ID comes from, in EMIT order — only
   *  id-producing ops land here (create-instance, create-run,
   *  propose/accept/reject). */
  receipt: Array<{ src: 'mut' | 'flow'; i: number }>;
}

type Res<T> = { ok: true; value: T } | { ok: false; refusal: Tree };
const ok = <T>(v: T): Res<T> => ({ ok: true, value: v });
const bad = (t: Tree): Res<never> => ({ ok: false, refusal: t });
const notSupported = (what: string, msg?: string): Res<never> =>
  bad(refusal('not-supported', what, msg));
const invalid = (what: string, msg?: string): Res<never> =>
  bad(refusal('invalid', what, msg));
const kind = (k: 'not-found' | 'already-exists') =>
  (what: string, msg?: string): Res<never> => bad(refusal(k, what, msg));

const KNOWN_UNIMPLEMENTED_OPS = new Set(['JOIN', 'LEAVE', 'PUBLISH']);
const DEFINITION_SYMBOLS: Set<string> = new Set([
  SD.SHAPE, SD.FLOW, SD.VIEW, SD.SOCIAL_DNA,
]);

/** Resolve an instance URI to the class name `mutate` wants
 *  (most specific class of the instance, local name). A refusal —
 *  ambiguous or unreadable — propagates to the caller. */
export type ResolveClass = (uri: string) => Promise<Res<string | undefined>>;

/** Flatten EMIT children: BATCH unwraps, EXPECT is the caller's. */
function flattenOps(children: Tree[]): Tree[] {
  const out: Tree[] = [];
  for (const c of children) {
    if (c.symbol === S.BATCH) out.push(...flattenOps(c.children ?? []));
    else if (c.symbol !== S.EXPECT) out.push(c);
  }
  return out;
}

function fieldTypeBad(meta: FieldMeta, node: Tree): Tree | undefined {
  const v = node.value;
  if (v === undefined || v === null) return undefined;
  const t = meta.type;
  const badType =
    ((t === 'string' || t === 'address') && typeof v !== 'string')
    || ((t === 'integer' || t === 'float') && typeof v !== 'number')
    || (t === 'boolean' && typeof v !== 'boolean');
  return badType
    ? refusal('invalid', `FIELD/${meta.symbol}`, `${meta.type} expected`)
    : undefined;
}

/**
 * EMIT children → installs + mutate ops. `catalog` is consulted only;
 * installs are applied by the caller after `registerShapes` succeeds.
 */
/** The stored members of an ORDERED relation, in stored order — read
 *  before an UPDATE that ADDs to or REMOVEs from it, so the order
 *  statement can be rewritten. */
export type ReadOrder = (id: string, wireClass: string, relation: string) => Promise<string[]>;

/** Order state of ORDERED relations inside one EMIT: the store does not
 *  see earlier ops of the same EMIT yet. Key `id \0 relation`. */
interface OrderCtx { read?: ReadOrder; pending: Map<string, string[]> }

export async function emitToOps(
  emitChildren: Tree[],
  catalog: ShapeCatalog,
  resolveClass: ResolveClass,
  namespace: string,
  readOrder?: ReadOrder,
): Promise<Res<EmitPlan>> {
  const orders: OrderCtx = { read: readOrder, pending: new Map() };
  const plan: EmitPlan = { installs: [], ops: [], flowOps: [], receipt: [] };
  // shapes defined by this EMIT itself (registered before the mutate lands)
  const installed = new Map<string, ShapeEntry>();
  const shapeOf = (name: string): ShapeEntry | undefined => {
    const n = symbolName(name);
    return installed.get(n) ?? [...installed.values()].find(e => e.wireName === name)
      ?? catalog.resolve(name);
  };
  // instances this EMIT creates (explicit IDs only) — UPDATE/DELETE ops later
  // in the same EMIT resolve them here; the store itself only sees them once
  // the mutate lands
  const minted = new Map<string, string>();
  const resolve: ResolveClass = async (uri) => {
    const m = minted.get(uri);
    return m !== undefined ? ok(m) : resolveClass(uri);
  };

  const result = await planOps();
  if (!result.ok) return result;
  // A relation names its target by the executor's class name, and points
  // at the target's shape URI (`shapeUri`) — resolved once every shape this
  // EMIT installs is known.
  for (const i of plan.installs) {
    for (const p of i.shape.properties) {
      if (p.target_class_name === undefined) continue;
      const spec = p.target_class_name;
      const wire = shapeOf(spec)?.wireName ?? spec;
      p.target_class_name = wire;
      p.class = shapeUri(namespace, spec, wire);
    }
  }
  return ok(plan);

  async function planOps(): Promise<Res<void>> {
  for (const op of flattenOps(emitChildren)) {
    switch (op.symbol) {
      case S.CREATE: {
        const r = await createOp(op, shapeOf, plan, installed, catalog, namespace, resolveClass, minted, orders);
        if (!r.ok) return r;
        break;
      }
      case S.UPDATE: {
        const r = await updateOp(op, shapeOf, resolve, orders);
        if (!r.ok) return r;
        plan.ops.push(r.value);
        break;
      }
      case S.DELETE: {
        const r = await deleteOp(op, resolve, shapeOf);
        if (!r.ok) return r;
        plan.ops.push(r.value);
        break;
      }
      case 'INVOKE': {
        const name = get(op, SD.NAME);
        const instance = get(op, S.INSTANCE);
        if (typeof name !== 'string' || typeof instance !== 'string') {
          return invalid('INVOKE', 'INVOKE needs a NAME and an INSTANCE address');
        }
        plan.receipt.push({ src: 'flow', i: plan.flowOps.length });
        plan.flowOps.push({ kind: 'invoke', name, instance });
        break;
      }
      case 'PROPOSE': {
        const r = proposeOp(op);
        if (!r.ok) return r;
        plan.receipt.push({ src: 'flow', i: plan.flowOps.length });
        plan.flowOps.push(r.value);
        break;
      }
      case 'ACCEPT':
      case 'REJECT': {
        const p = get(op, 'PROPOSAL');
        if (typeof p !== 'string') {
          return invalid(`EMIT/${op.symbol}/PROPOSAL`, `${op.symbol} needs a PROPOSAL address`);
        }
        plan.receipt.push({ src: 'flow', i: plan.flowOps.length });
        plan.flowOps.push({
          kind: op.symbol === 'ACCEPT' ? 'accept' : 'reject', proposal: p,
        });
        break;
      }
      default:
        if (KNOWN_UNIMPLEMENTED_OPS.has(op.symbol)) {
          return notSupported(`EMIT/${op.symbol}`);
        }
        return invalid(`EMIT/${op.symbol}`, 'unknown EMIT op');
    }
  }
  return ok(undefined);
  }
}

// ---- CREATE ----

async function createOp(
  op: Tree,
  shapeOf: (n: string) => ShapeEntry | undefined,
  plan: EmitPlan,
  installed: Map<string, ShapeEntry>,
  catalog: ShapeCatalog,
  namespace: string,
  resolveClass: ResolveClass,
  minted: Map<string, string>,
  orders: OrderCtx,
): Promise<Res<void>> {
  const first = op.children?.[0];
  if (first === undefined) return invalid('CREATE', 'CREATE needs a SHAPE child');
  if (first.symbol === SD.FLOW) {
    plan.flowOps.push({ kind: 'install-flow', def: first });
    return ok(undefined);
  }
  if (first.symbol === 'OPERATION') {
    plan.flowOps.push({ kind: 'install-operation', def: first });
    return ok(undefined);
  }
  if (first.symbol === SD.RUN) {
    const flowName = get(first, SD.FLOW);
    const instance = get(first, S.INSTANCE);
    if (typeof flowName !== 'string' || typeof instance !== 'string') {
      return invalid('CREATE/RUN', 'RUN needs a FLOW name and an INSTANCE address');
    }
    plan.receipt.push({ src: 'flow', i: plan.flowOps.length });
    plan.flowOps.push({ kind: 'create-run', flowName, instance });
    return ok(undefined);
  }
  if (DEFINITION_SYMBOLS.has(first.symbol) && first.symbol !== SD.SHAPE) {
    return notSupported(`EMIT/CREATE/${first.symbol}`);
  }
  if (first.symbol !== SD.SHAPE) {
    return invalid('CREATE', `unexpected child ${first.symbol}`);
  }
  if ((first.children ?? []).length > 0) {
    // a SHAPE definition — goes through registerShapes, not mutate
    const entry = entryFromDef(first);
    if (entry.symbol === 'REFUSAL') return bad(entry);
    const e = entry as ShapeEntry;
    if (catalog.get(e.symbol) !== undefined || installed.has(e.symbol)) {
      return kind('already-exists')('CREATE/SHAPE', `shape '${e.name}' already installed`);
    }
    const shape = shapeDefToShapeJson(first, namespace);
    plan.installs.push({ def: first, shape });
    installed.set(e.symbol, e);
    return ok(undefined);
  }
  return createInstance(op, first, shapeOf, plan, resolveClass, minted, orders);
}

async function createInstance(
  op: Tree,
  shapeNode: Tree,
  shapeOf: (n: string) => ShapeEntry | undefined,
  plan: EmitPlan,
  resolveClass: ResolveClass,
  minted: Map<string, string>,
  orders: OrderCtx,
): Promise<Res<void>> {
  if (typeof shapeNode.value !== 'string') {
    return invalid('CREATE/SHAPE', 'SHAPE needs a name value');
  }
  const shape = shapeOf(shapeNode.value);
  if (shape === undefined) {
    return invalid('CREATE/SHAPE', `unknown shape '${shapeNode.value}'`);
  }

  let id: string | undefined;
  const values: Record<string, unknown> = {};
  for (const c of op.children ?? []) {
    if (c === shapeNode) continue;
    if (c.symbol === S.ID) {
      if (typeof c.value !== 'string') return invalid('CREATE/ID', 'ID needs a string value');
      id = c.value;
      continue;
    }
    const meta = shape.fields.get(c.symbol);
    if (meta === undefined) {
      return invalid(`CREATE/${c.symbol}`, `no such field on ${shape.name}`);
    }
    const badType = fieldTypeBad(meta, c);
    if (badType) return bad(badType);
    if (meta.many) {
      (values[meta.name] ??= [] as unknown[]);
      (values[meta.name] as unknown[]).push(c.value ?? null);
    } else {
      values[meta.name] = c.value ?? null;
    }
  }
  for (const req of shape.required) {
    const meta = shape.fields.get(req)!;
    const v = values[meta.name];
    if (v === undefined || v === null || (Array.isArray(v) && v.length === 0)) {
      return invalid(`CREATE/${req}`, `missing required field ${req}`);
    }
  }
  if (id !== undefined) {
    if (minted.has(id)) {
      return kind('already-exists')('CREATE/ID', `duplicate address ${id}`);
    }
    const r = await resolveClass(id);
    if (!r.ok) return r;
    if (r.value !== undefined) {
      return kind('already-exists')('CREATE/ID', `duplicate address ${id}`);
    }
  }
  for (const meta of shape.fields.values()) {
    if (meta.ordered !== true) continue;
    const list = ((values[meta.name] as unknown[] | undefined) ?? []).map(String);
    if (list.length > 0) values[orderPropName(meta.name)] = JSON.stringify(list);
    if (id !== undefined) orders.pending.set(`${id}\0${meta.name}`, list);
  }
  plan.receipt.push({ src: 'mut', i: plan.ops.length });
  plan.ops.push({ op: 'create', class: shape.wireName, ...(id !== undefined ? { id } : {}), values });
  if (id !== undefined) minted.set(id, shape.name);
  return ok(undefined);
}

/** `PROPOSE ( RUN <addr>, TO_STATE "s", ?RATIONALE v, ?OUTPUTS (…))` —
 *  reachability and guard checks are the executor's (they come back as
 *  `FlowRefusal` data kinds). */
function proposeOp(op: Tree): Res<FlowOp> {
  const run = get(op, SD.RUN);
  const toState = get(op, SD.TO_STATE);
  if (typeof run !== 'string') {
    return invalid('EMIT/PROPOSE/RUN', 'PROPOSE needs a RUN address');
  }
  if (typeof toState !== 'string') {
    return invalid('EMIT/PROPOSE/TO_STATE', 'PROPOSE needs a TO_STATE name');
  }
  const out: Extract<FlowOp, { kind: 'propose' }> = { kind: 'propose', run, toState };
  const rationale = get(op, SD.RATIONALE);
  if (rationale !== undefined) out.rationale = rationale;
  const outputs = child(op, SD.OUTPUTS);
  if (outputs !== undefined) out.outputs = outputs;
  return ok(out);
}

// ---- UPDATE ----

async function updateOp(
  op: Tree,
  shapeOf: (n: string) => ShapeEntry | undefined,
  resolveClass: ResolveClass,
  orders: OrderCtx,
): Promise<Res<MutateOp>> {
  const instNode = op.children?.[0];
  if (instNode === undefined || instNode.symbol !== S.INSTANCE || typeof instNode.value !== 'string') {
    return invalid('UPDATE/INSTANCE', 'UPDATE needs an INSTANCE <address> child');
  }
  const addr = instNode.value;
  const classRes = await resolveClass(addr);
  if (!classRes.ok) return classRes;
  if (classRes.value === undefined) {
    return kind('not-found')('UPDATE/INSTANCE', `no instance ${addr}`);
  }
  const className = classRes.value;
  const shape = shapeOf(className);
  if (shape === undefined) {
    return invalid('UPDATE/INSTANCE', `instance of unknown shape '${className}'`);
  }

  const set: Record<string, unknown> = {};
  const add: Record<string, string[]> = {};
  const remove: Record<string, string[]> = {};
  for (const c of (op.children ?? []).slice(1)) {
    if (!([S.SET, S.ADD, S.REMOVE] as string[]).includes(c.symbol)) {
      return invalid(`UPDATE/${c.symbol}`, 'expected SET, ADD or REMOVE');
    }
    for (const f of c.children ?? []) {
      const meta = shape.fields.get(f.symbol);
      if (meta === undefined) {
        return invalid(`UPDATE/${f.symbol}`, `no such field on ${shape.name}`);
      }
      if (c.symbol !== S.REMOVE) {
        const badType = fieldTypeBad(meta, f);
        if (badType) return bad(badType);
      }
      if (c.symbol === S.SET) {
        // SET replaces the field's statements — on a collection, with the
        // given member list (one child = one member)
        set[meta.name] = meta.many ? [f.value ?? null] : (f.value ?? null);
      } else if (c.symbol === S.ADD) {
        if (meta.many) {
          (add[meta.name] ??= []).push(String(f.value));
        } else {
          set[meta.name] = f.value ?? null; // scalar add = replace
        }
      } else { // REMOVE
        if (f.value !== undefined) {
          if (meta.many) {
            (remove[meta.name] ??= []).push(String(f.value));
          } else {
            // `remove` is collections-only on the executor
            // (collection_targets errors on scalars) — there is no
            // conditional scalar clear, and `set: null` would erase
            // whatever is there. Refuse rather than write wrongly.
            return notSupported('UPDATE/REMOVE',
              `REMOVE ${f.symbol}="..." on a scalar has no conditional form — plain REMOVE ${f.symbol} clears the field`);
          }
        } else {
          set[meta.name] = meta.many ? [] : null;
        }
      }
    }
  }
  // required fields must stay written — mirror of the in-memory rule
  for (const req of shape.required) {
    const meta = shape.fields.get(req)!;
    const v = set[meta.name];
    if (v === null || (Array.isArray(v) && v.length === 0)) {
      return invalid(`UPDATE/${req}`, `missing required field ${req}`);
    }
  }
  // REMOVE(REL) + ADD(REL a, b, …) is a whole-list write: one `set` with
  // the members in order, so an ordered collection's entries follow it.
  for (const [n, members] of Object.entries(add)) {
    const cur = set[n];
    if (Array.isArray(cur) && cur.length === 0 && remove[n] === undefined) {
      set[n] = members;
      delete add[n];
    }
  }
  // ORDERED relations: rewrite the order statement. A whole-list set is
  // its own order; an ADD appends, a REMOVE drops — over the stored order.
  for (const meta of shape.fields.values()) {
    if (meta.ordered !== true) continue;
    const n = meta.name;
    if (set[n] === undefined && add[n] === undefined && remove[n] === undefined) continue;
    const key = `${addr}\0${n}`;
    let list: string[];
    if (Array.isArray(set[n])) {
      list = (set[n] as unknown[]).filter(v => v !== null).map(String);
    } else {
      list = orders.pending.get(key) ?? (orders.read ? await orders.read(addr, shape.wireName, n) : []);
    }
    const gone = new Set(remove[n] ?? []);
    list = list.filter(m => !gone.has(m));
    for (const m of add[n] ?? []) if (!list.includes(m)) list.push(m);
    orders.pending.set(key, list);
    set[orderPropName(n)] = list.length > 0 ? JSON.stringify(list) : null;
  }
  const uop: MutateOp = { op: 'update', class: shape.wireName, id: addr };
  if (Object.keys(set).length > 0) uop.set = set;
  if (Object.keys(add).length > 0) uop.add = add;
  if (Object.keys(remove).length > 0) uop.remove = remove;
  return ok(uop);
}

// ---- DELETE ----

async function deleteOp(
  op: Tree,
  resolveClass: ResolveClass,
  shapeOf: (n: string) => ShapeEntry | undefined,
): Promise<Res<MutateOp>> {
  const instNode = op.children?.[0];
  if (instNode === undefined || instNode.symbol !== S.INSTANCE || typeof instNode.value !== 'string') {
    return invalid('DELETE/INSTANCE', 'DELETE needs an INSTANCE <address> child');
  }
  const classRes = await resolveClass(instNode.value);
  if (!classRes.ok) return classRes;
  if (classRes.value === undefined) {
    return kind('not-found')('DELETE/INSTANCE', `no instance ${instNode.value}`);
  }
  const className = classRes.value;
  // a batch-minted instance reports its SPEC name — map to the wire class
  // name like updateOp does
  const shape = shapeOf(className);
  if (shape === undefined) {
    return invalid('DELETE/INSTANCE', `instance of unknown shape '${className}'`);
  }
  return ok({ op: 'delete', class: shape.wireName, id: instNode.value });
}
