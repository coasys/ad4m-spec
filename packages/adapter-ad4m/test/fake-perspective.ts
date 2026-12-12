/**
 * fake-perspective.ts — an in-memory `Ad4mPerspectivePort` for the
 * adapter's tests and the conformance suite.
 *
 * It mimics the executor on the calls the adapter uses:
 *   - `registerShapes`/`shapes`: a registry keyed by class local name
 *   - `modelQuery`: instances per class, the `where` subset the adapter
 *     emits (scalars, IN, not/eq/between/lt/lte/gt/gte/contains, author,
 *     some/none with nested clauses, OR/AND/NOT, instance keys, plus the
 *     `PropertyCondition` ops a flow `ModelQuery` carries — equals/in/
 *     exists/matches), order / limit / offset / count, `links`
 *     hydration into `__links`, and the hydrated fields a real row
 *     carries (`id`, `__subjectClass`, `author`, `timestamp`,
 *     `createdAt`, `updatedAt`, prop names)
 *   - `mutate`: validates against shapes (unknown class/property,
 *     required, notFound) and commits all ops or none; ids come back
 *     `mem://<n>` — memory-scope's scheme, so the literal EXPECT hashes
 *     in the shared vectors reproduce (see GAPS.md)
 *   - `subscribe`/`onQueryUpdate`/`disposeQuerySubscription`/
 *     `resyncSubscription`: re-answers after every commit, pushing a
 *     whole-result update — a legal wire form (the diff form is the
 *     other)
 *   - the flow calls: `addFlow` decodes the `SHACLFlow` links back into
 *     a definition; `proposeFlowTransition`/`acceptFlowProposal`/
 *     `rejectFlowProposal`/`flowStates` run the executor's fold —
 *     proposals in creation order fire when FROM_STATE is current, the
 *     target's REQUIRES ModelQueries hold (with `$flow.base`
 *     substituted), and its consensusRule's distinct-DID count is met
 *     (FROM_ROLE via `didProperty`). Refusals come back as the
 *     `FlowRefusal` `data.kind`s (409 semantics).
 *   - `sendSignalU`/`sendBroadcastU` + `addSignalHandler`: a shared
 *     signal bus — broadcast reaches every OTHER agent's handlers,
 *     signal only the addressed one's.
 *   - `get`/`create`: the `mem` language's content-addressed
 *     expressions; other languages error `unknownLanguage`.
 *
 * Two `FakePerspective`s built over one `SharedFake` are two agents on
 * one neighbourhood: same instances/shapes/flows/expressions/bus, each
 * signing links as its own DID. The executor's hard-wired classes —
 * `FlowInstance`, `FlowTransitionProposal` — register lazily on first
 * use, as on a real perspective.
 *
 * Passing the suite here proves the adapter's translation layer; it says
 * nothing about a real executor.
 */

import type { TreeValue } from '@ad4m-spec/core';
import {
  type Ad4mPerspectivePort, type Ad4mPerspectiveClientPort,
  type Ad4mNeighbourhoodPort, type Ad4mExpressionPort,
  type MutateOp, type MutateOptions, type PerspectiveMutateResult,
  type RegisterResult, type ShapeJson, type PropertyShapeJson,
  type SHACLShapeLike, type RegisteredShapeLike, type SHACLFlowLike,
  type Subscribed, type QueryUpdate, type QueryLagged,
  type FlowStateEntry, type FlowOutputRef, type FlowProposeResult, type FlowFireOutcome,
  type PerspectiveUnsignedInput, type PerspectiveExpressionLike,
  type ExpressionRenderedLike,
} from '../src/port.js';
import { decodeLiteral, localName } from '../src/shapes.js';
import { linksToFlowTree, type ModelQueryJson } from '../src/flowmap.js';
import type { ModelQueryJson as WhereJson, WhereClause, WhereOps, FieldCondition } from '../src/query.js';
import { readFlowDef } from '@ad4m-spec/core';

export interface FakeLink {
  author: string;
  timestamp: string;
  data: { source: string; predicate: string; target: string };
  proof: { key: string; signature: string; valid: boolean; invalid: boolean };
  status: null;
}

interface FakeInstance {
  id: string;
  classIri: string;
  links: FakeLink[];
}

interface FakeSub {
  query: { className: string | string[]; queryJson: string };
  revision: number;
}

interface StoredFakeFlow {
  flow: SHACLFlowLike;
  /** The def as `linksToFlowTree` + `readFlowDef` read it back —
   *  `requires`/`fromRole` values carry the stored ModelQuery JSON. */
  def: import('@ad4m-spec/core').FlowDef;
}

/** All mutable state — shared by every FakePerspective on one
 *  neighbourhood. */
export interface SharedFake {
  instances: Map<string, FakeInstance>;
  shapeReg: Map<string, { json: ShapeJson; hash: string }>;
  subs: Map<string, FakeSub>;
  updateListeners: Set<(u: QueryUpdate | QueryLagged) => void>;
  flowStore: Map<string, StoredFakeFlow>;
  expressions: Map<string, ExpressionRenderedLike>;
  signalBus: Map<string, Set<(expr: PerspectiveExpressionLike) => void>>;
  seq: number;
  idCounter: number;
  subCounter: number;
  proposalCounter: number;
  generation: number;
  /** Perspectives the agent list knows (for the fake home). */
  perspectives: Map<string, { uuid: string; name?: string; sharedUrl?: string }>;
  /** Published neighbourhoods: sharedUrl → the publisher's uuid —
   *  what `joinFromUrl` resolves against. */
  neighbourhoods: Map<string, string>;
  nhCounter: number;
}

export function createSharedFake(): SharedFake {
  return {
    instances: new Map(), shapeReg: new Map(), subs: new Map(),
    updateListeners: new Set(), flowStore: new Map(), expressions: new Map(),
    signalBus: new Map(), seq: 0, idCounter: 0, subCounter: 0,
    proposalCounter: 0, generation: 0, perspectives: new Map(),
    neighbourhoods: new Map(), nhCounter: 0,
  };
}

class PortError extends Error {
  constructor(public data: { kind: string; [k: string]: unknown }, message: string) {
    super(message);
  }
}

export interface FakePerspectiveOptions {
  agent?: string;
  /** Every signed link's author (a real executor signs as its agent). */
  linkAuthor?: string;
  /** Shared state — pass the same to several fakes for a neighbourhood. */
  shared?: SharedFake;
}

export function createFakePerspective(opts?: FakePerspectiveOptions): Ad4mPerspectivePort {
  return new FakePerspective(opts);
}

/** The executor's hard-wired flow shapes (`FlowModels.ts`), registered
 *  lazily on first access like `FlowInstance.start` does. */
const FLOW_INSTANCE_SHAPE: ShapeJson = {
  node_shape_uri: 'ad4m://FlowInstanceShape',
  target_class: 'ad4m://FlowInstance',
  properties: [
    { path: 'ad4m://flow/flow_uri', name: 'flowUri', min_count: 1, max_count: 1 },
    { path: 'ad4m://flow/base', name: 'subject', min_count: 1, max_count: 1 },
  ],
};
const FLOW_PROPOSAL_SHAPE: ShapeJson = {
  node_shape_uri: 'ad4m://FlowTransitionProposalShape',
  target_class: 'ad4m://FlowTransitionProposal',
  properties: [
    { path: 'ad4m://flow/instance', name: 'flowInstance', min_count: 1, max_count: 1 },
    { path: 'ad4m://flow/from_state', name: 'fromState', min_count: 1, max_count: 1 },
    { path: 'ad4m://flow/to_state', name: 'toState', min_count: 1, max_count: 1 },
    { path: 'ad4m://flow/proposer', name: 'proposer', min_count: 1, max_count: 1 },
    { path: 'ad4m://flow/rationale', name: 'rationale' },
    { path: 'ad4m://flow/nonce', name: 'nonce' },
    { path: 'ad4m://acceptedBy', name: 'acceptedBy', collection: true },
  ],
};
const FLOW_CLASS_SHAPES: Record<string, ShapeJson> = {
  FlowInstance: FLOW_INSTANCE_SHAPE,
  FlowTransitionProposal: FLOW_PROPOSAL_SHAPE,
};

export class FakePerspective implements Ad4mPerspectivePort,
  Ad4mPerspectiveClientPort, Ad4mNeighbourhoodPort, Ad4mExpressionPort {
  uuid = 'fake-perspective';
  client: Ad4mPerspectiveClientPort = this;

  private agent: string;
  private shared: SharedFake;

  constructor(opts?: FakePerspectiveOptions) {
    this.agent = opts?.linkAuthor ?? opts?.agent ?? 'did:test:alice';
    this.shared = opts?.shared ?? createSharedFake();
  }

  private now(): string {
    return new Date(Date.parse('2026-01-01T00:00:00Z') + (++this.shared.seq) * 1000).toISOString();
  }

  /** Lazily install the hard-wired flow shapes the first time a flow
   *  class is named (as the executor registers them on first mint). */
  private ensureFlowShapes(names: string[]): void {
    for (const n of names) {
      const shape = FLOW_CLASS_SHAPES[n];
      if (shape !== undefined && !this.shared.shapeReg.has(n)) {
        this.shared.shapeReg.set(n, { json: shape, hash: `sha256:${stableHash(JSON.stringify(shape))}` });
      }
    }
  }

  // ---- shapes ----

  async registerShapes(shapes: SHACLShapeLike[]): Promise<RegisterResult> {
    const written: string[] = [];
    for (const s of shapes) {
      const json = s.toJSON();
      if (json.target_class === undefined) {
        throw new PortError({ kind: 'invalidShape' }, 'shape has no target_class');
      }
      const name = localName(json.target_class);
      const hash = `sha256:${stableHash(JSON.stringify(json))}`;
      this.shared.shapeReg.set(name, { json, hash });
      written.push(name);
    }
    return { unchanged: [], written, generation: ++this.shared.generation };
  }

  async shapes(names?: string[]): Promise<RegisteredShapeLike[]> {
    const out: RegisteredShapeLike[] = [];
    for (const [name, entry] of this.shared.shapeReg) {
      if (names !== undefined && !names.includes(name)) continue;
      const json = entry.json;
      out.push({ name, shape: { toJSON: () => json }, hash: entry.hash });
    }
    return out;
  }

  async subjectClassesOf(uris: string[]): Promise<Record<string, string[]>> {
    const out: Record<string, string[]> = {};
    for (const u of uris) {
      const inst = this.shared.instances.get(u);
      if (inst) out[u] = [inst.classIri];
    }
    return out;
  }

  // ---- modelQuery ----

  async modelQuery(
    className: string | string[], queryJson: string,
  ): Promise<{ instances: any[]; totalCount?: number; nextCursor?: string }> {
    const names = Array.isArray(className) ? className : [className];
    this.ensureFlowShapes(names);
    const iris: string[] = [];
    for (const n of names) {
      const iri = this.shared.shapeReg.get(n)?.json.target_class;
      if (iri === undefined) {
        throw new PortError(
          { kind: 'unknownClass', class_name: n, registered: [...this.shared.shapeReg.keys()] },
          `UnknownClass ${n}`);
      }
      iris.push(iri);
    }
    const query = JSON.parse(queryJson) as WhereJson;
    let list = [...this.shared.instances.values()].filter(i => iris.includes(i.classIri));
    if (query.where !== undefined) {
      list = list.filter(i => this.matchesWhere(i, query.where!));
    }
    if (query.order !== undefined && query.order.length > 0) {
      const orders = query.order;
      list = [...list].sort((a, b) => {
        for (const [key, dir] of orders) {
          const ka = this.orderKey(a, key), kb = this.orderKey(b, key);
          if (ka === undefined && kb === undefined) continue;
          if (ka === undefined) return 1;
          if (kb === undefined) return -1;
          const cmp = typeof ka === 'number' && typeof kb === 'number'
            ? ka - kb : String(ka) < String(kb) ? -1 : String(ka) > String(kb) ? 1 : 0;
          if (cmp !== 0) return cmp * (dir === 'DESC' ? -1 : 1);
        }
        return 0;
      });
    }
    const total = list.length;
    if (query.offset !== undefined) list = list.slice(query.offset);
    if (query.limit !== undefined) list = list.slice(0, query.limit);
    return {
      instances: list.map(i => this.hydrate(i, query.links)),
      ...(query.count ? { totalCount: total } : {}),
    };
  }

  private orderKey(inst: FakeInstance, key: string): TreeValue | undefined {
    switch (key) {
      case 'createdAt': return this.createdAt(inst);
      case 'updatedAt': return this.updatedAt(inst);
      case 'timestamp': return this.createdAt(inst);
      case 'author': return this.author(inst);
      case 'id': case 'baseExpression': return inst.id;
      default: {
        const prop = this.propOf(inst, key);
        if (prop === undefined) return undefined;
        const rows = this.linksOf(inst, prop);
        if (rows.length === 0) return undefined;
        return decodeLiteral(rows[0].data.target);
      }
    }
  }

  private propOf(inst: FakeInstance, name: string): PropertyShapeJson | undefined {
    const shape = this.shared.shapeReg.get(localName(inst.classIri))?.json;
    return shape?.properties.find(p => p.name === name);
  }

  private linksOf(inst: FakeInstance, prop: PropertyShapeJson): FakeLink[] {
    return inst.links.filter(l => l.data.predicate === prop.path && l.data.source === inst.id);
  }

  private author(inst: FakeInstance): string | undefined {
    return inst.links[0]?.author;
  }
  private createdAt(inst: FakeInstance): string | undefined {
    return inst.links[0]?.timestamp;
  }
  private updatedAt(inst: FakeInstance): string | undefined {
    return inst.links[inst.links.length - 1]?.timestamp;
  }

  private matchesWhere(inst: FakeInstance, where: WhereClause): boolean {
    for (const [key, cond] of Object.entries(where)) {
      if (cond === undefined) continue;
      if (key === 'OR') {
        if (!(cond as WhereClause[]).some(b => this.matchesWhere(inst, b))) return false;
        continue;
      }
      if (key === 'AND') {
        if (!(cond as WhereClause[]).every(b => this.matchesWhere(inst, b))) return false;
        continue;
      }
      if (key === 'NOT') {
        if (this.matchesWhere(inst, cond as WhereClause)) return false;
        continue;
      }
      if (key === 'author') {
        if (!matchAuthor(this.author(inst), cond)) return false;
        continue;
      }
      if (key === 'createdAt' || key === 'updatedAt' || key === 'timestamp') {
        const v = key === 'updatedAt' ? this.updatedAt(inst) : this.createdAt(inst);
        if (!this.matchValue(v, cond as FieldCondition)) return false;
        continue;
      }
      if (key === 'id' || key === 'baseExpression') {
        if (!this.matchValue(inst.id, cond as FieldCondition)) return false;
        continue;
      }
      const prop = this.propOf(inst, key);
      if (prop === undefined) {
        // executor declines a where naming a property the class lacks
        return false;
      }
      if (!this.matchProp(inst, prop, cond as FieldCondition)) return false;
    }
    return true;
  }

  private matchValue(v: TreeValue | undefined, cond: FieldCondition): boolean {
    if (v === undefined) return false;
    if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
      const ops = cond as WhereOps;
      return this.valueOpsSatisfy(v, ops, undefined);
    }
    const values = Array.isArray(cond) ? cond : [cond];
    return values.some(x => x === v);
  }

  /** The ops of a where-field condition hold on ONE link (eq/not/etc on
   *  the decoded target, author on the link's author, some on the
   *  target instance). `PropertyCondition` forms a flow `ModelQuery`
   *  uses — `{equals}`, `{in}`, `{exists}`, `{matches}` — land here
   *  too. */
  private matchProp(inst: FakeInstance, prop: PropertyShapeJson, cond: FieldCondition): boolean {
    const rows = this.linksOf(inst, prop);
    if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
      const ops = cond as WhereOps & { equals?: unknown; exists?: true; matches?: string };
      const keys = Object.keys(ops);
      if (keys.length === 0) return true;
      if (ops.exists === true) return rows.length > 0;
      if (ops.matches !== undefined) {
        return rows.some(l => {
          const v = decodeLiteral(l.data.target);
          try {
            return typeof v === 'string' && new RegExp(String(ops.matches), 'i').test(v);
          } catch { return false; }
        });
      }
      if (ops.none !== undefined) {
        return !rows.some(l => this.linkSatisfies(inst, prop, l, ops.none as WhereClause, ops));
      }
      const inner = ops.some !== undefined ? ops.some as WhereClause : undefined;
      return rows.some(l => this.linkSatisfies(inst, prop, l, inner, ops));
    }
    const values = Array.isArray(cond) ? cond : [cond];
    return rows.some(l => values.some(v => v === decodeLiteral(l.data.target)));
  }

  private linkSatisfies(
    inst: FakeInstance, prop: PropertyShapeJson, row: FakeLink,
    inner: WhereClause | undefined, ops: WhereOps,
  ): boolean {
    if (ops.author !== undefined && !matchAuthor(row.author, ops.author)) return false;
    const value = decodeLiteral(row.data.target);
    if (!this.valueOpsSatisfy(value, ops, row)) return false;
    if (inner !== undefined) {
      if (Object.keys(inner).length === 0) return true;
      const target = this.shared.instances.get(row.data.target);
      if (target === undefined) return false;
      // executor declines when the relation has no resolvable target shape
      const shape = this.shared.shapeReg.get(localName(target.classIri));
      if (shape === undefined) return false;
      if (!this.matchesWhere(target, inner)) return false;
    }
    return true;
  }

  private valueOpsSatisfy(v: TreeValue, ops: WhereOps, _row: FakeLink | undefined): boolean {
    const o = ops as WhereOps & { equals?: unknown };
    if (o.equals !== undefined) {
      const eqs = Array.isArray(o.equals) ? o.equals : [o.equals];
      if (!eqs.some(x => x === v)) return false;
    }
    if (ops.eq !== undefined) {
      const eqs = Array.isArray(ops.eq) ? ops.eq : [ops.eq];
      if (!eqs.some(x => x === v)) return false;
    }
    if (ops.not !== undefined) {
      const ns = Array.isArray(ops.not) ? ops.not : [ops.not];
      if (ns.some(x => x === v)) return false;
    }
    if (ops.in !== undefined) {
      if (!ops.in.some(x => x === v)) return false;
    }
    if (v === null) return false;
    if (ops.between !== undefined) {
      const [lo, hi] = ops.between;
      if (lo == null || hi == null || !(v >= lo && v <= hi)) return false;
    }
    if (ops.lt != null && !(v < ops.lt)) return false;
    if (ops.lte != null && !(v <= ops.lte)) return false;
    if (ops.gt != null && !(v > ops.gt)) return false;
    if (ops.gte != null && !(v >= ops.gte)) return false;
    if (ops.contains !== undefined) {
      // executor semantics: string contains, ignoring case
      if (!(typeof v === 'string' && typeof ops.contains === 'string'
        && v.toLowerCase().includes(ops.contains.toLowerCase()))) return false;
    }
    if (ops.some !== undefined && Object.keys(ops.some).length > 0) {
      // handled in linkSatisfies
    }
    return true;
  }

  private hydrate(inst: FakeInstance, linkProps?: string[]): any {
    const shape = this.shared.shapeReg.get(localName(inst.classIri))?.json;
    const out: Record<string, unknown> = {
      id: inst.id,
      baseExpression: inst.id,
      __subjectClass: inst.classIri,
      __subjectClasses: [inst.classIri],
      author: this.author(inst),
      timestamp: this.createdAt(inst),
      createdAt: this.createdAt(inst),
      updatedAt: this.updatedAt(inst),
    };
    const links: Record<string, FakeLink[]> = {};
    for (const p of shape?.properties ?? []) {
      if (p.name === undefined) continue;
      const rows = this.linksOf(inst, p);
      if (linkProps?.includes(p.name)) links[p.name] = rows;
      const vals = rows.map(r => decodeLiteral(r.data.target));
      if (vals.length === 0) continue;
      out[p.name] = p.collection === true ? vals : vals.length === 1 ? vals[0] : vals;
    }
    if (linkProps !== undefined && linkProps.length > 0) out.__links = links;
    return out;
  }

  // ---- mutate ----

  async mutate(ops: MutateOp[], _options?: MutateOptions): Promise<PerspectiveMutateResult> {
    this.ensureFlowShapes(ops.map(o => o.class));
    // validate + stage against a shadow, then commit — all or nothing
    const staged = new Map<string, FakeInstance>(
      [...this.shared.instances.entries()].map(([k, v]) => [k, { ...v, links: [...v.links] }]));
    const ids: string[] = [];
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      try {
        ids.push(this.applyOp(staged, op));
      } catch (e) {
        if (e instanceof PortError) {
          throw new PortError({ ...e.data, op_index: i }, e.message);
        }
        throw e;
      }
    }
    this.shared.instances = staged;
    this.fireSubscriptions();
    return { ids };
  }

  private applyOp(instances: Map<string, FakeInstance>, op: MutateOp): string {
    if (op.op === 'create') return this.applyCreate(instances, op);
    if (op.op === 'update') return this.applyUpdate(instances, op);
    return this.applyDelete(instances, op);
  }

  private shapeEntry(className: string): { name: string; json: ShapeJson } {
    this.ensureFlowShapes([className]);
    const e = this.shared.shapeReg.get(className);
    if (e === undefined) {
      throw new PortError(
        { kind: 'unknownClass', class_name: className, registered: [...this.shared.shapeReg.keys()] },
        `UnknownClass ${className}`);
    }
    return { name: className, json: e.json };
  }

  private applyCreate(instances: Map<string, FakeInstance>, op: Extract<MutateOp, { op: 'create' }>): string {
    const { json: shape } = this.shapeEntry(op.class);
    if (op.id !== undefined && !/^[a-z][a-z0-9+.-]*:/i.test(op.id)) {
      throw new PortError({ kind: 'invalidUri', field: 'id', value: op.id }, `invalid uri ${op.id}`);
    }
    const id = op.id ?? `mem://${++this.shared.idCounter}`;
    if (instances.has(id)) {
      throw new PortError({ kind: 'alreadyExists', class_name: op.class, base_uri: id }, `already exists ${id}`);
    }
    const links: FakeLink[] = [];
    const values = op.values ?? {};
    const errors: unknown[] = [];
    for (const [name, v] of Object.entries(values)) {
      const prop = shape.properties.find(p => p.name === name);
      if (prop === undefined) {
        errors.push({ property: name, constraint: 'unknown' });
        continue;
      }
      const items = Array.isArray(v) ? v : [v];
      for (const item of items) {
        if (item === null || item === undefined) continue;
        links.push({
          author: this.agent, timestamp: this.now(),
          data: { source: id, predicate: prop.path, target: encodeTarget(item) },
          proof: { key: 'fake', signature: 'fake', valid: true, invalid: false },
          status: null,
        });
      }
    }
    for (const p of shape.properties) {
      if (p.name === undefined) continue;
      const n = this.linksOf({ id, classIri: shape.target_class, links }, p).length;
      if ((p.min_count ?? 0) > n) errors.push({ property: p.name, constraint: 'minCount' });
      if (p.max_count !== undefined && n > p.max_count) errors.push({ property: p.name, constraint: 'maxCount' });
    }
    if (errors.length > 0) {
      throw new PortError({ kind: 'validation', class_name: op.class, errors },
        `validation ${op.class}: ${JSON.stringify(errors)}`);
    }
    instances.set(id, { id, classIri: shape.target_class, links });
    return id;
  }

  private applyUpdate(instances: Map<string, FakeInstance>, op: Extract<MutateOp, { op: 'update' }>): string {
    const { json: shape } = this.shapeEntry(op.class);
    const inst = instances.get(op.id);
    if (inst === undefined || inst.classIri !== shape.target_class) {
      throw new PortError({ kind: 'notFound', class_name: op.class, base_uri: op.id }, `not found ${op.id}`);
    }
    const propNamed = (n: string): PropertyShapeJson => {
      const p = shape.properties.find(x => x.name === n);
      if (p === undefined) {
        throw new PortError({ kind: 'validation', class_name: op.class, errors: [{ property: n, constraint: 'unknown' }] },
          `unknown property ${n}`);
      }
      return p;
    };
    const newLink = (p: PropertyShapeJson, item: unknown): FakeLink => ({
      author: this.agent, timestamp: this.now(),
      data: { source: inst.id, predicate: p.path, target: encodeTarget(item) },
      proof: { key: 'fake', signature: 'fake', valid: true, invalid: false },
      status: null,
    });
    const isCollection = (p: PropertyShapeJson) => p.collection === true || (p.max_count ?? 0) !== 1;

    // executor order: set, then remove, then add
    for (const [name, v] of Object.entries(op.set ?? {})) {
      const p = propNamed(name);
      inst.links = inst.links.filter(l => l.data.predicate !== p.path);
      const items = Array.isArray(v) ? v : (v === null || v === '' ? [] : [v]);
      for (const item of items) inst.links.push(newLink(p, item));
    }
    for (const [name, vs] of Object.entries(op.remove ?? {})) {
      const p = propNamed(name);
      inst.links = inst.links.filter(l =>
        !(l.data.predicate === p.path && vs.some(v => encodeTarget(v) === l.data.target)));
    }
    for (const [name, vs] of Object.entries(op.add ?? {})) {
      const p = propNamed(name);
      if (!isCollection(p)) {
        inst.links = inst.links.filter(l => l.data.predicate !== p.path);
        if (vs.length > 0) inst.links.push(newLink(p, vs[vs.length - 1]));
      } else {
        for (const v of vs) inst.links.push(newLink(p, v));
      }
    }
    const errors: unknown[] = [];
    for (const p of shape.properties) {
      if (p.name === undefined) continue;
      const n = this.linksOf(inst, p).length;
      if ((p.min_count ?? 0) > n) errors.push({ property: p.name, constraint: 'minCount' });
      if (p.max_count !== undefined && n > p.max_count) errors.push({ property: p.name, constraint: 'maxCount' });
    }
    if (errors.length > 0) {
      throw new PortError({ kind: 'validation', class_name: op.class, errors },
        `validation ${op.class}: ${JSON.stringify(errors)}`);
    }
    return op.id;
  }

  private applyDelete(instances: Map<string, FakeInstance>, op: Extract<MutateOp, { op: 'delete' }>): string {
    const { json: shape } = this.shapeEntry(op.class);
    const inst = instances.get(op.id);
    if (inst === undefined || inst.classIri !== shape.target_class) {
      throw new PortError({ kind: 'notFound', class_name: op.class, base_uri: op.id }, `not found ${op.id}`);
    }
    instances.delete(op.id);
    for (const other of instances.values()) {
      other.links = other.links.filter(l => l.data.target !== op.id);
    }
    return op.id;
  }

  // ---- subscriptions ----

  async subscribe(
    _uuid: string,
    query: { sparql: string } | { className: string | string[]; queryJson: string },
  ): Promise<Subscribed> {
    if ('sparql' in query) {
      throw new PortError({ kind: 'notSupported' }, 'the fake answers shape queries only');
    }
    this.ensureFlowShapes(Array.isArray(query.className) ? query.className : [query.className]);
    const subscriptionId = `sub-${++this.shared.subCounter}`;
    this.shared.subs.set(subscriptionId, { query, revision: 0 });
    const result = await this.modelQuery(query.className, query.queryJson);
    return { subscriptionId, result, revision: 0 };
  }

  onQueryUpdate(cb: (update: QueryUpdate | QueryLagged) => void): () => void {
    this.shared.updateListeners.add(cb);
    return () => this.shared.updateListeners.delete(cb);
  }

  async disposeQuerySubscription(_uuid: string, subscriptionId: string): Promise<boolean> {
    return this.shared.subs.delete(subscriptionId);
  }

  async resyncSubscription(_uuid: string, subscriptionId: string): Promise<{ revision: number; result: unknown }> {
    const sub = this.shared.subs.get(subscriptionId);
    if (sub === undefined) throw new PortError({ kind: 'notFound' }, `no subscription ${subscriptionId}`);
    const result = await this.modelQuery(sub.query.className, sub.query.queryJson);
    return { revision: sub.revision, result };
  }

  private fireSubscriptions(): void {
    for (const [id, sub] of this.shared.subs) {
      void this.modelQuery(sub.query.className, sub.query.queryJson)
        .then(result => {
          sub.revision += 1;
          const update: QueryUpdate = { subscriptionId: id, revision: sub.revision, result };
          for (const l of this.shared.updateListeners) l(update);
        });
    }
  }

  // ---- signals ----
  //
  // The signal bus: broadcast reaches every OTHER agent's handlers on
  // the shared store (loopback adds the sender's own); sendSignalU
  // reaches only the addressed agent. Both deliver a signed-looking
  // PerspectiveExpression — the author is the sender's DID.

  async sendSignalU(remoteAgentDid: string, payload: PerspectiveUnsignedInput): Promise<boolean> {
    const expr: PerspectiveExpressionLike = {
      author: this.agent, timestamp: this.now(), data: payload,
      proof: { key: 'fake', signature: 'fake', valid: true },
    };
    for (const l of this.shared.signalBus.get(remoteAgentDid) ?? []) l(expr);
    return true;
  }

  async sendBroadcastU(
    payload: PerspectiveUnsignedInput, loopback = false,
  ): Promise<boolean> {
    const expr: PerspectiveExpressionLike = {
      author: this.agent, timestamp: this.now(), data: payload,
      proof: { key: 'fake', signature: 'fake', valid: true },
    };
    for (const [did, handlers] of this.shared.signalBus) {
      if (did === this.agent && !loopback) continue;
      for (const l of handlers) l(expr);
    }
    return true;
  }

  addSignalHandler(handler: (payload: PerspectiveExpressionLike) => void): void {
    let set = this.shared.signalBus.get(this.agent);
    if (!set) {
      set = new Set();
      this.shared.signalBus.set(this.agent, set);
    }
    set.add(handler);
  }

  removeSignalHandler(handler: (payload: PerspectiveExpressionLike) => void): void {
    this.shared.signalBus.get(this.agent)?.delete(handler);
  }

  // ---- expressions (RESOLVE): only the `mem` language is hosted ----

  async get(url: string): Promise<ExpressionRenderedLike> {
    if (!url.startsWith('mem:')) {
      throw new PortError({ kind: 'unknownLanguage' },
        `no language for '${url.split(':')[0]}' (only 'mem')`);
    }
    const e = this.shared.expressions.get(url);
    if (e === undefined) {
      throw new PortError({ kind: 'expressionNotFound' }, `nothing at ${url}`);
    }
    return e;
  }

  async create(content: unknown, languageAddress: string): Promise<string> {
    if (languageAddress !== 'mem') {
      throw new PortError({ kind: 'unknownLanguage' },
        `language '${languageAddress}' is not hosted here (only 'mem')`);
    }
    const data = typeof content === 'string' ? content : JSON.stringify(content);
    const url = `mem:${stableHash(data)}`;
    if (!this.shared.expressions.has(url)) {
      this.shared.expressions.set(url, {
        author: this.agent, timestamp: this.now(), data,
        proof: { key: 'fake', signature: 'fake', valid: true },
      });
    }
    return url;
  }

  // ---- flows ----

  async sdnaFlows(): Promise<string[]> { return [...this.shared.flowStore.keys()]; }

  async getFlow(name: string): Promise<SHACLFlowLike | null> {
    return this.shared.flowStore.get(name)?.flow ?? null;
  }

  async addFlow(name: string, flow: SHACLFlowLike): Promise<void> {
    // decode the written links into the engine's definition — a flow is
    // what its links say, nothing else
    const tree = linksToFlowTree(flow.flowUri, flow.toLinks());
    const r = readFlowDef(tree);
    if ('error' in r) {
      throw new PortError({ kind: 'invalidFlow' }, `flow '${name}': ${r.error.message}`);
    }
    this.shared.flowStore.set(name, { flow, def: r.def });
    this.fireSubscriptions();
  }

  private flowOfUri(flowUri: string): StoredFakeFlow | undefined {
    for (const f of this.shared.flowStore.values()) {
      if (f.flow.flowUri === flowUri) return f;
    }
    return undefined;
  }

  /** `subject` of a FlowInstance row (the run's base instance). */
  private runSubject(inst: FakeInstance): string | undefined {
    const p = this.propOf(inst, 'subject');
    const rows = p !== undefined ? this.linksOf(inst, p) : [];
    const v = rows[0] !== undefined ? decodeLiteral(rows[0].data.target) : undefined;
    return typeof v === 'string' ? v : undefined;
  }

  private runFlowUri(inst: FakeInstance): string | undefined {
    const p = this.propOf(inst, 'flowUri');
    const rows = p !== undefined ? this.linksOf(inst, p) : [];
    const v = rows[0] !== undefined ? decodeLiteral(rows[0].data.target) : undefined;
    return typeof v === 'string' ? v : undefined;
  }

  /** The run's proposals, oldest first (createdAt of the proposal's own
   *  links — every link of a mint carries the mint time). */
  private proposalsOf(inst: FakeInstance): FakeInstance[] {
    const shape = this.shared.shapeReg.get('FlowTransitionProposal')?.json;
    if (shape === undefined) return [];
    const instProp = shape.properties.find(p => p.name === 'flowInstance')!;
    return [...this.shared.instances.values()]
      .filter(i => i.classIri === shape.target_class)
      .filter(i => this.linksOf(i, instProp).some(l => l.data.target === inst.id))
      .sort((a, b) => (this.createdAt(a) ?? '') < (this.createdAt(b) ?? '') ? -1 : 1);
  }

  private propLinkValue(inst: FakeInstance, name: string): string | undefined {
    const p = this.propOf(inst, name);
    if (p === undefined) return undefined;
    const rows = this.linksOf(inst, p);
    if (rows.length === 0) return undefined;
    const v = decodeLiteral(rows[0].data.target);
    return typeof v === 'string' ? v : undefined;
  }

  /** Distinct voters: the proposer plus every `ad4m://acceptedBy` link
   *  whose author is the DID it names (the self-authorship rule). */
  private votersOf(proposal: FakeInstance): string[] {
    const voters: string[] = [];
    const proposer = this.propLinkValue(proposal, 'proposer');
    if (proposer !== undefined) voters.push(proposer);
    const p = this.propOf(proposal, 'acceptedBy');
    for (const l of p !== undefined ? this.linksOf(proposal, p) : []) {
      const did = decodeLiteral(l.data.target);
      if (l.author === did && typeof did === 'string' && !voters.includes(did)) {
        voters.push(did);
      }
    }
    return voters;
  }

  /** A REQUIRES/FROM_ROLE `ModelQuery` against the store: `$flow.base`,
   *  `$flow.instance`/`$flow.uri` and `$did` substituted in where
   *  values, then `className` + `where` (with `id` matching the row's
   *  own URI). Shape 1 (didProperty) only — `$did`-templated
   *  Shape 2 needs the per-candidate pass the engine does; the fake
   *  evaluates per DID too (see `roleMatches`). */
  private evalModelQuery(
    mq: ModelQueryJson, base: string | undefined, instanceUri: string, did?: string,
  ): any[] {
    const substitute = (v: unknown): unknown => {
      if (typeof v !== 'string') return v;
      if (v === '$flow.base') return base ?? v;
      if (v === '$flow.instance' || v === '$flow.uri') return instanceUri;
      if (v === '$did') return did ?? v;
      return v;
    };
    const where: WhereClause = {};
    for (const [k, v] of Object.entries(mq.where ?? {})) {
      where[k] = substitute(v) as FieldCondition;
    }
    const iri = this.shared.shapeReg.get(mq.className)?.json.target_class;
    if (iri === undefined) return [];
    return [...this.shared.instances.values()]
      .filter(i => i.classIri === iri)
      .filter(i => this.matchesWhere(i, where));
  }

  /** State guard: every ModelQuery in the state's REQUIRES has ≥1 hit,
   *  bound to the run's base (`id: $flow.base` — the adapter writes it). */
  private requiresMet(
    requiresJson: string | undefined, base: string | undefined, instanceUri: string,
  ): boolean {
    if (requiresJson === undefined) return true;
    let queries: ModelQueryJson[];
    try { queries = JSON.parse(requiresJson) as ModelQueryJson[]; }
    catch { return false; }
    return queries.every(mq =>
      this.evalModelQuery(mq, base, instanceUri).length
        >= ((mq.count as { min?: number } | undefined)?.min ?? 1));
  }

  /** FROM_ROLE members: the `didProperty` field's values on the role
   *  query's matches. */
  private roleMembers(
    roleJson: unknown, base: string | undefined, instanceUri: string,
  ): Set<string> {
    const members = new Set<string>();
    const mq = roleJson as ModelQueryJson;
    if (mq === null || typeof mq !== 'object' || typeof mq.className !== 'string') return members;
    const didProp = mq.didProperty;
    for (const inst of this.evalModelQuery(mq, base, instanceUri)) {
      const p = this.propOf(inst, didProp ?? 'did');
      for (const l of p !== undefined ? this.linksOf(inst, p) : []) {
        const v = decodeLiteral(l.data.target);
        if (typeof v === 'string') members.add(v);
      }
    }
    return members;
  }

  /** The executor's fold: proposals in creation order; one fires when
   *  its FROM_STATE is current, the target state's REQUIRES holds, and
   *  the target's consensusRule counts enough distinct qualifying DIDs. */
  private deriveState(inst: FakeInstance): string {
    const flowUri = this.runFlowUri(inst);
    const stored = flowUri !== undefined ? this.flowOfUri(flowUri) : undefined;
    if (stored === undefined) return '';
    const def = stored.def;
    if (def.states.length === 0) return '';
    const initial = [...def.states].sort(
      (a, b) => a.value - b.value || (a.name < b.name ? -1 : 1))[0].name;
    const base = this.runSubject(inst);
    let current = initial;
    for (const p of this.proposalsOf(inst)) {
      const from = this.propLinkValue(p, 'fromState');
      const to = this.propLinkValue(p, 'toState');
      if (from !== current || to === undefined) continue;
      const toDef = def.states.find(s => s.name === to);
      if (toDef === undefined) continue;
      if (!this.stateRequiresMet(stored, to, base, inst.id)) continue;
      if (!this.consensusMet(stored, toDef.consensus, this.votersOf(p), base, inst.id)) continue;
      current = to;
    }
    return current;
  }

  /** The REQUIRES JSON stored on a state URI (decoded off the def tree:
   *  `linksToFlowTree` puts it back verbatim). */
  private stateRequiresMet(
    stored: StoredFakeFlow, stateName: string,
    base: string | undefined, instanceUri: string,
  ): boolean {
    const st = stored.def.states.find(s => s.name === stateName);
    if (st?.requires === undefined) return true;
    return this.requiresMet(st.requires, base, instanceUri);
  }

  private consensusMet(
    stored: StoredFakeFlow,
    rule: { n: number; fromRole?: unknown } | undefined,
    voters: string[], base: string | undefined, instanceUri: string,
  ): boolean {
    if (rule === undefined) return voters.length >= 1;
    let eligible = voters;
    if (rule.fromRole !== undefined) {
      // `fromRole` decodes off the def as its JSON string
      const role = typeof rule.fromRole === 'string'
        ? JSON.parse(rule.fromRole) : rule.fromRole;
      const members = this.roleMembers(role, base, instanceUri);
      eligible = voters.filter(v => members.has(v));
    }
    return eligible.length >= rule.n;
  }

  private flowRefusal(data: { kind: string; [k: string]: unknown }): PortError {
    return new PortError(data, `${data.kind}: ${JSON.stringify(data)}`);
  }

  async proposeFlowTransition(
    instanceUri: string, toState: string, rationale?: string, _outputs?: FlowOutputRef[],
  ): Promise<FlowProposeResult> {
    this.ensureFlowShapes(['FlowInstance', 'FlowTransitionProposal']);
    const inst = this.shared.instances.get(instanceUri);
    if (inst === undefined || inst.classIri !== FLOW_INSTANCE_SHAPE.target_class) {
      throw this.flowRefusal({ kind: 'no-instance', instance: instanceUri });
    }
    const flowUri = this.runFlowUri(inst);
    const stored = flowUri !== undefined ? this.flowOfUri(flowUri) : undefined;
    if (stored === undefined) {
      throw this.flowRefusal({ kind: 'no-instance', instance: instanceUri });
    }
    const current = this.deriveState(inst);
    if (!stored.def.transitions.some(tr => tr.fromState === current && tr.toState === toState)) {
      throw this.flowRefusal({ kind: 'not-reachable', from: current, to: toState });
    }
    const base = this.runSubject(inst);
    if (!this.stateRequiresMet(stored, toState, base, inst.id)) {
      throw this.flowRefusal({ kind: 'guard-unmet', to: toState });
    }
    // an open proposal on the same edge by the same agent answers itself
    const open = this.proposalsOf(inst).find(p =>
      this.propLinkValue(p, 'fromState') === current
      && this.propLinkValue(p, 'toState') === toState
      && this.propLinkValue(p, 'proposer') === this.agent);
    if (open !== undefined) {
      return { proposalUri: open.id, minted: false, recordedVote: true, outcomes: [] };
    }
    const id = `ad4m://flow/proposal/${++this.shared.proposalCounter}`;
    const links: FakeLink[] = [];
    const mk = (predicate: string, target: string): void => {
      links.push({
        author: this.agent, timestamp: this.now(),
        data: { source: id, predicate, target },
        proof: { key: 'fake', signature: 'fake', valid: true, invalid: false },
        status: null,
      });
    };
    mk('ad4m://flow/instance', inst.id);
    mk('ad4m://flow/from_state', `literal:string:${current}`);
    mk('ad4m://flow/to_state', `literal:string:${toState}`);
    mk('ad4m://flow/proposer', `literal:string:${this.agent}`);
    mk('ad4m://flow/nonce', `literal:string:${id}`);
    if (rationale !== undefined) mk('ad4m://flow/rationale', `literal:string:${encodeURIComponent(rationale)}`);
    this.shared.instances.set(id, {
      id, classIri: FLOW_PROPOSAL_SHAPE.target_class!, links,
    });
    const outcome = this.firedOutcome(stored, inst, id, current, toState);
    this.fireSubscriptions();
    return {
      proposalUri: id, minted: true, recordedVote: true,
      outcomes: outcome !== undefined ? [outcome] : [],
    };
  }

  /** Did `proposal` fire on its mint/accept? — the fold lands on the
   *  target state only when the edge's conditions all hold. */
  private firedOutcome(
    stored: StoredFakeFlow, inst: FakeInstance, proposalUri: string,
    from: string, to: string,
  ): FlowFireOutcome | undefined {
    const base = this.runSubject(inst);
    if (!this.stateRequiresMet(stored, to, base, inst.id)) return undefined;
    const proposal = this.shared.instances.get(proposalUri);
    if (proposal === undefined) return undefined;
    const toDef = stored.def.states.find(s => s.name === to);
    if (!this.consensusMet(stored, toDef?.consensus, this.votersOf(proposal), base, inst.id)) {
      return undefined;
    }
    if (this.deriveState(inst) !== to) return undefined;
    return {
      instanceUri: inst.id, fromState: from, toState: to,
      voters: this.votersOf(proposal), contributingProposalUris: [proposalUri],
    };
  }

  async acceptFlowProposal(proposalUri: string): Promise<FlowFireOutcome[]> {
    this.ensureFlowShapes(['FlowInstance', 'FlowTransitionProposal']);
    const proposal = this.shared.instances.get(proposalUri);
    if (proposal === undefined || proposal.classIri !== FLOW_PROPOSAL_SHAPE.target_class) {
      throw this.flowRefusal({ kind: 'no-proposal', proposal: proposalUri });
    }
    const instProp = this.propOf(proposal, 'flowInstance')!;
    const instId = this.linksOf(proposal, instProp)[0]?.data.target;
    const inst = instId !== undefined ? this.shared.instances.get(instId) : undefined;
    if (inst === undefined) {
      throw this.flowRefusal({ kind: 'no-instance', instance: String(instId) });
    }
    const ab = this.propOf(proposal, 'acceptedBy')!;
    const already = this.linksOf(proposal, ab).some(
      l => l.author === this.agent && decodeLiteral(l.data.target) === this.agent);
    if (!already) {
      proposal.links.push({
        author: this.agent, timestamp: this.now(),
        data: { source: proposal.id, predicate: ab.path, target: encodeTarget(this.agent) },
        proof: { key: 'fake', signature: 'fake', valid: true, invalid: false },
        status: null,
      });
    }
    const flowUri = this.runFlowUri(inst);
    const stored = flowUri !== undefined ? this.flowOfUri(flowUri) : undefined;
    const outcome = stored !== undefined
      ? this.firedOutcome(stored, inst, proposalUri,
          this.propLinkValue(proposal, 'fromState') ?? '',
          this.propLinkValue(proposal, 'toState') ?? '')
      : undefined;
    this.fireSubscriptions();
    return outcome !== undefined ? [outcome] : [];
  }

  async rejectFlowProposal(proposalUri: string): Promise<number> {
    this.ensureFlowShapes(['FlowInstance', 'FlowTransitionProposal']);
    const proposal = this.shared.instances.get(proposalUri);
    if (proposal === undefined || proposal.classIri !== FLOW_PROPOSAL_SHAPE.target_class) {
      throw this.flowRefusal({ kind: 'no-proposal', proposal: proposalUri });
    }
    if (this.propLinkValue(proposal, 'proposer') === this.agent) {
      this.shared.instances.delete(proposal.id);
      for (const other of this.shared.instances.values()) {
        other.links = other.links.filter(l => l.data.target !== proposal.id);
      }
      this.fireSubscriptions();
      return 1;
    }
    const ab = this.propOf(proposal, 'acceptedBy')!;
    const mine = this.linksOf(proposal, ab).find(
      l => l.author === this.agent && decodeLiteral(l.data.target) === this.agent);
    if (mine === undefined) {
      throw this.flowRefusal({ kind: 'not-your-proposal', proposal: proposalUri, agent: this.agent });
    }
    proposal.links = proposal.links.filter(l => l !== mine);
    this.fireSubscriptions();
    return 1;
  }

  async flowStates(instances?: string[]): Promise<FlowStateEntry[]> {
    this.ensureFlowShapes(['FlowInstance']);
    const rows = [...this.shared.instances.values()]
      .filter(i => i.classIri === FLOW_INSTANCE_SHAPE.target_class)
      .filter(i => instances === undefined || instances.includes(i.id));
    const out: FlowStateEntry[] = [];
    for (const inst of rows) {
      const s = this.deriveState(inst);
      out.push({ instance: inst.id, currentState: s === '' ? null : s, derivedAt: this.now() });
    }
    return out;
  }
}

// ---- the fake home (agent/perspectives/neighbourhoods ports) ----
//
// One `FakeHome` per agent over the same `SharedFake`: publishing a
// perspective mints a `nh://` URL any agent can `joinFromUrl` (the join
// mints its own local perspective handle carrying the sharedUrl — the
// same shape `NeighbourhoodClient.joinFromUrl` returns).

import type {
  Ad4mAgentPort, Ad4mPerspectivesPort, Ad4mNeighbourhoodsPort,
  PerspectiveHandleLike,
} from '../src/port.js';

export class FakeHome implements Ad4mAgentPort, Ad4mPerspectivesPort, Ad4mNeighbourhoodsPort {
  constructor(
    private readonly did: string,
    private readonly shared: SharedFake,
  ) {}

  async me(): Promise<{ did: string }> {
    return { did: this.did };
  }

  async all(): Promise<PerspectiveHandleLike[]> {
    return [...this.shared.perspectives.values()];
  }

  async byUUID(uuid: string): Promise<PerspectiveHandleLike | null> {
    return this.shared.perspectives.get(uuid) ?? null;
  }

  async add(name: string): Promise<PerspectiveHandleLike> {
    const handle = { uuid: `persp-${++this.shared.nhCounter}`, name };
    this.shared.perspectives.set(handle.uuid, handle);
    return handle;
  }

  async remove(uuid: string): Promise<PerspectiveHandleLike | null> {
    const h = this.shared.perspectives.get(uuid);
    if (h === undefined) return null;
    this.shared.perspectives.delete(uuid);
    if (h.sharedUrl !== undefined) this.shared.neighbourhoods.delete(h.sharedUrl);
    return h;
  }

  async joinFromUrl(url: string): Promise<PerspectiveHandleLike> {
    if (!this.shared.neighbourhoods.has(url)) {
      throw new PortError({ kind: 'neighbourhoodNotFound' }, `no neighbourhood ${url}`);
    }
    const handle = { uuid: `persp-${++this.shared.nhCounter}`, sharedUrl: url };
    this.shared.perspectives.set(handle.uuid, handle);
    return handle;
  }

  async publishFromPerspective(
    perspectiveUUID: string, _linkLanguage: string, _meta: PerspectiveUnsignedInput,
  ): Promise<string> {
    const h = this.shared.perspectives.get(perspectiveUUID);
    if (h === undefined) {
      throw new PortError({ kind: 'perspectiveNotFound' }, `no perspective ${perspectiveUUID}`);
    }
    const url = `nh://${perspectiveUUID}`;
    h.sharedUrl = url;
    this.shared.neighbourhoods.set(url, perspectiveUUID);
    return url;
  }
}

export function createFakeHome(did: string, shared: SharedFake): {
  agent: Ad4mAgentPort;
  perspectives: Ad4mPerspectivesPort;
  neighbourhoods: Ad4mNeighbourhoodsPort;
} {
  const h = new FakeHome(did, shared);
  return { agent: h, perspectives: h, neighbourhoods: h };
}

function encodeTarget(v: unknown): string {
  if (typeof v === 'boolean') return `literal:boolean:${v}`;
  if (typeof v === 'number') return `literal:number:${v}`;
  const s = String(v);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^[a-z][a-z0-9+.-]*:[^/]/i.test(s)) {
    // a URI-looking string is a link to an instance/expression — AD4M
    // stores it verbatim, not as a literal
    return s;
  }
  return `literal:string:${encodeURIComponent(s)}`;
}

function matchAuthor(author: string | undefined, cond: unknown): boolean {
  if (typeof cond === 'string') return author === cond;
  if (Array.isArray(cond)) return cond.includes(author);
  if (cond !== null && typeof cond === 'object') {
    const c = cond as { not?: string | string[]; contains?: string };
    if (c.not !== undefined) {
      const ns = Array.isArray(c.not) ? c.not : [c.not];
      if (author !== undefined && ns.includes(author)) return false;
    }
    if (c.contains !== undefined && !(author?.includes(c.contains) ?? false)) return false;
    return true;
  }
  return false;
}

function stableHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
