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
 *     earliest-settled declared edge out of each state (`foldFlowRun`), the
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
import { linksToFlowTree, RDF_TYPE, type ModelQueryJson } from '../src/flowmap.js';
import type { ModelQueryJson as WhereJson, WhereClause, WhereOps, FieldCondition } from '../src/query.js';
import { readFlowDef, foldFlowRun, type FoldAtom, type FoldVote, type FoldSettledEdge } from '@ad4m-spec/core';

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
  /** When true, subscription updates go out as `{ids, upsert,
   *  totalCount}` diffs — the other wire form LiveQuery.update carries
   *  (the default is a whole `result` per revision). */
  diffUpdates?: boolean;
  /** Fired inside `subscribe` after the subscription is registered but
   *  before its first result is computed — a test can commit a write
   *  here to exercise "an update lands while subscribe is in flight". */
  onBeforeSubscribeResult?: (subscriptionId: string) => void;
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
    { path: 'ad4m://flow/proposer', name: 'proposer', min_count: 1, max_count: 1, getter: 'ad4m://getter/self-authorship' },
    { path: 'ad4m://flow/rationale', name: 'rationale' },
    { path: 'ad4m://flow/nonce', name: 'nonce' },
    { path: 'ad4m://acceptedBy', name: 'acceptedBy', collection: true, getter: 'ad4m://getter/self-authorship' },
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
      // shacl_parser: a class is named by its target class's local name,
      // and the shape URI must end with `<class>Shape`.
      if (typeof json.node_shape_uri !== 'string' || !json.node_shape_uri.endsWith(`${name}Shape`)) {
        throw new PortError({ kind: 'invalidShape' },
          `node_shape_uri ${json.node_shape_uri} must end with ${name}Shape for class ${name}`);
      }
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

  /** `subjectClassesOf` (subject_classes_of.rs): membership is
   *  STRUCTURAL and not exclusive — a URI conforms to every class whose
   *  required triples it carries. Required triples = flags with a fixed
   *  value + required properties (`min_count >= 1`, no getter); ordering
   *  is most-specific-first (more required triples), ties alphabetical.
   *  A URI no registered class matches is absent from the answer. */
  async subjectClassesOf(uris: string[]): Promise<Record<string, string[]>> {
    const out: Record<string, string[]> = {};
    const classes = [...this.shared.shapeReg.values()]
      .map(e => ({ name: localName(e.json.target_class), triples: requiredTriples(e.json) }))
      .filter(c => c.triples !== undefined && c.triples.length > 0);
    for (const u of uris) {
      const inst = this.shared.instances.get(u);
      if (inst === undefined) continue;
      const matched = classes.filter(c => c.triples!.every(tr =>
        tr.value !== undefined
          ? inst.links.some(l => l.data.predicate === tr.path && l.data.target === tr.value)
          : inst.links.some(l => l.data.predicate === tr.path && l.data.source === inst.id)));
      matched.sort((a, b) => b.triples!.length - a.triples!.length
        || a.name.localeCompare(b.name));
      if (matched.length > 0) out[u] = matched.map(c => c.name);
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
      const post = !(orders.length === 1 && this.orderPushable(names, orders[0][0]));
      list = [...list].sort((a, b) => {
        for (const [key, dir] of orders) {
          const ka = this.orderKey(a, key, post), kb = this.orderKey(b, key, post);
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

  /** `order` semantics split two ways on the executor
   *  (model_query/query.rs `order_fully_pushable`): a SINGLE pushable key
   *  sorts in the store — `timestamp`/`createdAt`/`updatedAt` all map to
   *  `MIN(?timestamp)`, the EARLIEST link time — while several keys, or
   *  one it cannot push, sort the hydrated rows afterwards, where
   *  `updatedAt` is the LATEST link time. `post` selects which read. */
  private orderKey(inst: FakeInstance, key: string, post: boolean): TreeValue | undefined {
    switch (key) {
      case 'createdAt': case 'timestamp': return this.createdAt(inst);
      case 'updatedAt': return post ? this.updatedAt(inst) : this.createdAt(inst);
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

  /** Can the store sort by `key` on every queried class? — timestamp
   *  synonyms and non-collection properties only (query.rs
   *  `order_fully_pushable`; the `$`-projection and relation-path forms
   *  the adapter never emits are not mirrored). */
  private orderPushable(names: string[], key: string): boolean {
    if (key === 'timestamp' || key === 'createdAt' || key === 'updatedAt') return true;
    return names.every(n => {
      const p = this.shared.shapeReg.get(n)?.json.properties.find(p => p.name === key);
      return p !== undefined && !isCollectionProp(p);
    });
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
    if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
      // not a valid `WhereOps` (unknown keys or wrong operand types) →
      // untagged serde falls through to `SubClause`, and a SubClause under
      // an instance key matches nothing (filtering.rs `matches_condition`).
      if (!isWhereOpsShape(cond)) return false;
      if (v === undefined) return false;
      return this.matchesOps(v, cond as WhereOps);
    }
    const values = Array.isArray(cond) ? cond : [cond];
    return v !== undefined && values.some(x => condValEq(v, x));
  }

  /** The ops of a where-field condition hold on ONE link (eq/not/etc on
   *  the decoded target, author on the link's author, some/none on the
   *  target instance). Mirrors the executor's two failure modes the
   *  adapter must not paper over:
   *    - a condition object that is not a valid `WhereOps` deserializes
   *      as `SubClause` and matches NOTHING (filtering.rs:187) — the
   *      `equals`/`in`/`exists`/`matches` of a flow `PropertyCondition`
   *      are not `WhereOps` keys and meet that fate here;
   *    - `some`/`none` compile only for relation properties
   *      (sparql_builder.rs relation arm); on a scalar property the leaf
   *      is declined and the post-hydration filter fails closed on the
   *      quantifier (`matches_ops` L237) — the query returns no rows. */
  private matchProp(inst: FakeInstance, prop: PropertyShapeJson, cond: FieldCondition): boolean {
    const rows = this.linksOf(inst, prop);
    if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
      if (!isWhereOpsShape(cond)) return false;
      const ops = cond as WhereOps;
      if (ops.some !== undefined || ops.none !== undefined) {
        // quantifiers exist only on relations; a scalar property carrying
        // one is declined, and the post-filter then holds no row
        if (!isRelationProp(prop)) return false;
        // `some`+`none` has no single reading — declined; a value operator
        // beside a quantifier would be dropped on the way out — declined
        if (ops.some !== undefined && ops.none !== undefined) return false;
        if (ops.not !== undefined || ops.eq !== undefined || ops.contains !== undefined
            || ops.between !== undefined || ops.lt != null || ops.lte != null
            || ops.gt != null || ops.gte != null) return false;
        const inner = (ops.some ?? ops.none) as WhereClause;
        const hit = rows.some(l => this.linkSatisfies(inst, prop, l, inner, ops));
        return ops.none !== undefined ? !hit : hit;
      }
      return rows.some(l => this.linkSatisfies(inst, prop, l, undefined, ops));
    }
    const values = Array.isArray(cond) ? cond : [cond];
    return rows.some(l => values.some(v => condValEq(decodeLiteral(l.data.target), v)));
  }

  private linkSatisfies(
    inst: FakeInstance, prop: PropertyShapeJson, row: FakeLink,
    inner: WhereClause | undefined, ops: WhereOps,
  ): boolean {
    if (ops.author !== undefined && !matchAuthor(row.author, ops.author)) return false;
    const value = decodeLiteral(row.data.target);
    // `author`/`some`/`none` are link/clause conditions, consumed here —
    // the value ops are what remain (`matches_ops` would fail closed on
    // the stripped keys, which is why they cannot reach it).
    const { author: _a, some: _s, none: _n, ...valueOps } = ops;
    // a scalar property's ops COMPILE into SPARQL (sparql_builder Ops
    // arm — value ops on `STR(?v)`/`parse_literal(?v)`); a relation's
    // op leaf declines and the post-hydration filter runs instead. The
    // two disagree once: `xsd:double` does not read RFC 3339 while the
    // Rust `to_f64` does.
    if (!this.matchesOps(value, valueOps as WhereOps, !isRelationProp(prop))) return false;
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

  /** `matches_ops` (filtering.rs L212-409) + the compiled scalar leaf
   *  (sparql_builder Ops arm L2023-2155). `some`/`none`/`author` fail
   *  closed post-hydration; `eq` is malformed beside another operator.
   *  `lt/lte/gt/gte/between` are f64-only on the wire.
   *
   *  `compiled` distinguishes whose coercion applies:
   *   - a compiled scalar leaf compares `STR(?v)` — `contains` is a
   *     substring test over the value's string form, and numeric ops go
   *     through `xsd:double`, which reads numeric strings but NOT
   *     RFC 3339 (a date string under `lt` simply does not bind);
   *   - a declined leaf / an instance key (`id`, `createdAt`…) falls to
   *     `matches_ops` — `contains` is substring-on-string only, and the
   *     value side coerces via `to_f64`, which DOES parse RFC 3339 →
   *     epoch ms. */
  private matchesOps(v: TreeValue, ops: WhereOps, compiled: boolean = false): boolean {
    if (ops.some !== undefined || ops.none !== undefined
        || ops.author !== undefined) return false;
    if (ops.eq !== undefined) {
      const other = ops.not !== undefined || ops.contains !== undefined
        || ops.between !== undefined || ops.lt != null || ops.lte != null
        || ops.gt != null || ops.gte != null;
      if (other) return false;
      // `eq_normalized` unwraps an ops-shaped operand into the ops
      // themselves (`{eq:{lt:5}}` ≡ `{lt:5}`); a clause-shaped operand is
      // a SubClause — matches nothing.
      const eq = ops.eq as unknown;
      if (eq !== null && typeof eq === 'object' && !Array.isArray(eq)) {
        return isWhereOpsShape(eq) ? this.matchesOps(v, eq as WhereOps, compiled) : false;
      }
      return (Array.isArray(eq) ? eq : [eq]).some(x => condValEq(v, x));
    }
    if (ops.not !== undefined) {
      const ns = Array.isArray(ops.not) ? ops.not : [ops.not];
      if (ns.some(x => condValEq(v, x as TreeValue))) return false;
    }
    const numOps = (ops.lt ?? undefined) !== undefined || (ops.lte ?? undefined) !== undefined
      || (ops.gt ?? undefined) !== undefined || (ops.gte ?? undefined) !== undefined
      || ops.between !== undefined;
    // xsd:double reads numeric strings; to_f64 additionally reads RFC 3339
    const n = compiled ? strictNum(v) : toF64(v);
    if (n !== undefined) {
      if (ops.lt != null && !(n < ops.lt)) return false;
      if (ops.lte != null && !(n <= ops.lte)) return false;
      if (ops.gt != null && !(n > ops.gt)) return false;
      if (ops.gte != null && !(n >= ops.gte)) return false;
      if (ops.between !== undefined && ops.between[0] != null && ops.between[1] != null
          && !(n >= ops.between[0]! && n <= ops.between[1]!)) return false;
    } else if (numOps) {
      // a non-numeric value under a numeric comparator — no match
      return false;
    }
    if (ops.contains !== undefined) {
      const c = ops.contains;
      const needle = (typeof c === 'string' ? c : JSON.stringify(c)).toLowerCase();
      if (compiled) {
        // CONTAINS(LCASE(STR(?v))) — the value's string form, whatever
        // its type (number 5 → "5"); an absent link never binds ?v.
        const str = typeof v === 'string' ? v : JSON.stringify(v);
        return (str ?? 'null').toLowerCase().includes(needle);
      }
      if (typeof v === 'string') return v.toLowerCase().includes(needle);
      if (Array.isArray(v)) return v.some(item => item === c);
      return false;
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
      const raw = this.linksOf(inst, p);
      // the hydrated VALUE goes through the property's getter
      // (`__links` is the raw decorated rows — links.rs);
      // hydration (hydration.rs): a collection reads in link-timestamp
      // order — equal timestamps have no defined order, so the fake breaks
      // ties by target — unless its shape declares `ordering`, whose
      // entries keep the order it was written in.
      const ordered = p.collection === true && p.ordering === undefined && p.getter === undefined
        ? [...raw].sort((a, b) => a.timestamp.localeCompare(b.timestamp)
          || a.data.target.localeCompare(b.data.target))
        : raw;
      if (linkProps?.includes(p.name)) links[p.name] = ordered;
      const rows = getterRows(ordered, p.getter);
      const vals = rows.map(r => decodeLiteral(r.data.target));
      if (vals.length === 0) continue;
      out[p.name] = p.collection === true ? vals : vals.length === 1 ? vals[0] : vals;
    }
    if (linkProps !== undefined && linkProps.length > 0) {
      // resolve_link_keys (model_query/links.rs): each requested entry
      // is a declared property name (→ its predicate's rows, keyed by the
      // requested spelling) or an absolute predicate IRI (annotation
      // links like the role-grant tombstone) — anything else is an
      // error, never an empty list.
      for (const key of linkProps) {
        if (links[key] !== undefined) continue;
        const prop = shape?.properties.find(p => p.name === key && p.path !== undefined);
        const predicate = prop?.path ?? (/^[a-z][a-z0-9+.-]*:/i.test(key) ? key : undefined);
        if (predicate === undefined) {
          throw new PortError(
            { kind: 'invalidQuery' },
            `links: '${key}' is neither a property of class ${localName(inst.classIri)} nor an absolute predicate IRI`);
        }
        links[key] = inst.links
          .filter(l => l.data.predicate === predicate && l.data.source === inst.id);
      }
      out.__links = links;
    }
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
    // constructor_actions mint the instance's fixed links (the executor
    // runs them on create) — e.g. a `@Flag` type marker.
    for (const a of shape.constructor_actions ?? []) {
      if (a.action !== 'addLink' || a.source !== 'this' || a.target === 'value') continue;
      links.push({
        author: this.agent, timestamp: this.now(),
        data: { source: id, predicate: a.predicate, target: a.target },
        proof: { key: 'fake', signature: 'fake', valid: true, invalid: false },
        status: null,
      });
    }
    const values = op.values ?? {};
    // links one op writes land with one timestamp, as on the executor
    const opTs = this.now();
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
          author: this.agent, timestamp: opTs,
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
    const opTs = this.now(); // one timestamp per op, as on the executor
    const newLink = (p: PropertyShapeJson, item: unknown): FakeLink => ({
      author: this.agent, timestamp: opTs,
      data: { source: inst.id, predicate: p.path, target: encodeTarget(item) },
      proof: { key: 'fake', signature: 'fake', valid: true, invalid: false },
      status: null,
    });
    // executor order: set, then remove, then add (mut.rs L951-1089).
    // `remove`/`add` go through `collection_targets` — collections only;
    // on a scalar property the op errors instead of writing anything.
    for (const [name, v] of Object.entries(op.set ?? {})) {
      const p = propNamed(name);
      inst.links = inst.links.filter(l => l.data.predicate !== p.path);
      const items = Array.isArray(v) ? v : (v === null || v === '' ? [] : [v]);
      for (const item of items) inst.links.push(newLink(p, item));
    }
    for (const [name, vs] of Object.entries(op.remove ?? {})) {
      const p = propNamed(name);
      if (!isCollectionProp(p)) {
        throw new PortError(
          { kind: 'notCollection', class_name: op.class, property: name },
          `remove on non-collection property ${name}`);
      }
      inst.links = inst.links.filter(l =>
        !(l.data.predicate === p.path && vs.some(v => encodeTarget(v) === l.data.target)));
    }
    for (const [name, vs] of Object.entries(op.add ?? {})) {
      const p = propNamed(name);
      if (!isCollectionProp(p)) {
        throw new PortError(
          { kind: 'notCollection', class_name: op.class, property: name },
          `add on non-collection property ${name}`);
      }
      for (const v of vs) inst.links.push(newLink(p, v));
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

  /**
   * Test support — `PerspectiveProxy.addLink`: a raw signed link outside
   * the model layer. `mutate` only writes a shape's declared properties,
   * so annotation links like the role-grant tombstone
   * (`ad4m://flow/role_grant_revoked`, monotonic.rs:108) land this way.
   * Fires subscriptions like any commit.
   */
  async addLink(link: {
    data: { source: string; predicate: string; target: string };
    author?: string;
    timestamp?: string;
  }): Promise<void> {
    const inst = this.shared.instances.get(link.data.source);
    if (inst === undefined) {
      throw new PortError({ kind: 'notFound' }, `not found ${link.data.source}`);
    }
    inst.links.push({
      author: link.author ?? this.agent,
      timestamp: link.timestamp ?? this.now(),
      data: { source: link.data.source, predicate: link.data.predicate, target: link.data.target },
      proof: { key: 'fake', signature: 'fake', valid: true, invalid: false },
      status: null,
    });
    this.fireSubscriptions();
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
    this.shared.onBeforeSubscribeResult?.(subscriptionId);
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
          const update: QueryUpdate = this.shared.diffUpdates
            ? {
              subscriptionId: id, revision: sub.revision,
              ids: result.instances.map((i: { id: string }) => i.id),
              upsert: result.instances,
              totalCount: result.totalCount,
            }
            : { subscriptionId: id, revision: sub.revision, result };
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
      author: this.agent, timestamp: this.now(),
      // As the executor delivers them: link expressions, not plain links.
      data: { links: payload.links.map(l => ({ author: this.agent, timestamp: this.now(), data: l })) } as unknown as PerspectiveUnsignedInput,
      proof: { key: 'fake', signature: 'fake', valid: true },
    };
    for (const l of this.shared.signalBus.get(remoteAgentDid) ?? []) l(expr);
    return true;
  }

  async sendBroadcastU(
    payload: PerspectiveUnsignedInput, loopback = false,
  ): Promise<boolean> {
    const expr: PerspectiveExpressionLike = {
      author: this.agent, timestamp: this.now(),
      // As the executor delivers them: link expressions, not plain links.
      data: { links: payload.links.map(l => ({ author: this.agent, timestamp: this.now(), data: l })) } as unknown as PerspectiveUnsignedInput,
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

  async get(url: string): Promise<ExpressionRenderedLike>;
  /** `PerspectiveProxy.get(LinkQuery)` — the perspective's raw link
   *  read: stored flow links (`ad4m://specBy*`, which `toLinks` keeps
   *  here and a real executor's parsed `toLinks` drops) plus every
   *  instance link. The fake's expression `get` shares the name, so
   *  the query object is dispatched on shape, not signature. */
  async get(query: { source?: string; predicate?: string; target?: string }):
    Promise<Array<{ data: Ad4mLink }>>;
  async get(urlOrQuery: string | { source?: string; predicate?: string; target?: string }):
    Promise<ExpressionRenderedLike | Array<{ data: Ad4mLink }>> {
    if (typeof urlOrQuery !== 'string') {
      const q = urlOrQuery;
      const out: Array<{ data: Ad4mLink }> = [];
      const push = (data: Ad4mLink): void => {
        if (q.source !== undefined && data.source !== q.source) return;
        if (q.predicate !== undefined && data.predicate !== q.predicate) return;
        if (q.target !== undefined && data.target !== q.target) return;
        out.push({ data });
      };
      for (const f of this.shared.flowStore.values()) {
        for (const l of f.flow.toLinks()) push(l);
      }
      for (const inst of this.shared.instances.values()) {
        for (const l of inst.links) push(l.data);
      }
      return out;
    }
    if (!urlOrQuery.startsWith('mem:')) {
      throw new PortError({ kind: 'unknownLanguage' },
        `no language for '${urlOrQuery.split(':')[0]}' (only 'mem')`);
    }
    const e = this.shared.expressions.get(urlOrQuery);
    if (e === undefined) {
      throw new PortError({ kind: 'expressionNotFound' }, `nothing at ${urlOrQuery}`);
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

  /** The engine's catalogue (`load_shacl_flows`): a flow counts only when
   *  its links carry `<rdf-syntax-ns#type → ad4m://Flow`. The fake's
   *  `addFlow` stores whatever it is given — the check lands here, where
   *  the executor's propose/accept/derive read the catalogue. */
  private flowOfUri(flowUri: string): StoredFakeFlow | undefined {
    for (const f of this.shared.flowStore.values()) {
      if (f.flow.flowUri === flowUri
        && f.flow.toLinks().some(l =>
          l.source === flowUri && l.predicate === RDF_TYPE && l.target === 'ad4m://Flow')) {
        return f;
      }
    }
    return undefined;
  }

  /** The `anyhow` the executor returns when an instance's flow is not in
   *  the catalogue — a plain 500, not a `FlowRefusal` (propose.rs L166,
   *  accept.rs L115). */
  private catalogueError(flowUri: string | undefined): Error {
    return new Error(`flow \`${flowUri ?? ''}\` is not in the catalogue`);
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
    const rows = getterRows(this.linksOf(inst, p), p.getter);
    if (rows.length === 0) return undefined;
    const v = decodeLiteral(rows[0].data.target);
    return typeof v === 'string' ? v : undefined;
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
      const c = propertyConditionToWhere(v);
      where[k] = (typeof c === 'string' ? substitute(c) : c) as FieldCondition;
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

  /** The executor's fold (`flow_instance/fold/mod.rs`, via
   *  `foldFlowRun` in @ad4m-spec/core): walk from the first state and,
   *  out of each state, take the declared edge whose quorum settled
   *  earliest by the voters' own link timestamps — the proposer's
   *  earliest own link (atom/mod.rs `earliest_proposer_timestamp`), each
   *  accepter's `acceptedBy` link. Votes are filtered by FROM_ROLE; the
   *  target's REQUIRES is re-checked as memory-scope does (the
   *  executor checks it at propose time only — spec/NOTES.md).
   *  `fired` marks that at least one edge moved the run — a mint whose
   *  fold took nothing has never been derived, which `flowStates`
   *  reports as `currentState: null` ("stands at the first state").
   *  `undefined` means the run's flow cannot be read here — the engine
   *  would not have derived this instance either, so `flowStates` omits
   *  the entry rather than inventing a state. */
  private deriveState(
    inst: FakeInstance,
  ): { state: string; fired: boolean; settled: FoldSettledEdge[] } | undefined {
    const flowUri = this.runFlowUri(inst);
    const stored = flowUri !== undefined ? this.flowOfUri(flowUri) : undefined;
    if (stored === undefined) return undefined;
    const def = stored.def;
    if (def.states.length === 0) return undefined;
    const initial = [...def.states].sort(
      (a, b) => a.value - b.value || (a.name < b.name ? -1 : 1))[0].name;
    const base = this.runSubject(inst);
    const atoms: FoldAtom[] = [];
    for (const p of this.proposalsOf(inst)) {
      const from = this.propLinkValue(p, 'fromState');
      const to = this.propLinkValue(p, 'toState');
      if (from === undefined || to === undefined) continue;
      const toDef = def.states.find(s => s.name === to);
      const votes = this.votesOf(p);
      const eligible = this.eligibleVoters(toDef?.consensus, votes.map(v => v.did), base, inst.id);
      atoms.push({ uri: p.id, fromState: from, toState: to,
        votes: votes.filter(v => eligible.includes(v.did)) });
    }
    const result = foldFlowRun({
      genesis: initial,
      transitions: def.transitions,
      atoms,
      ruleFor: to => ({ n: def.states.find(s => s.name === to)?.consensus?.n ?? 1 }),
      edgeOpen: (_from, to) => def.states.some(s => s.name === to)
        && this.stateRequiresMet(stored, to, base, inst.id),
    });
    return { state: result.state, fired: result.settled.length > 0, settled: result.settled };
  }

  /** Each voter with their own timestamp: the proposer at the earliest
   *  link they signed on the proposal, accepters at their `acceptedBy`
   *  link (the getter's rows only). */
  private votesOf(proposal: FakeInstance): FoldVote[] {
    const votes: FoldVote[] = [];
    const proposer = this.propLinkValue(proposal, 'proposer');
    if (proposer !== undefined) {
      const own = proposal.links.filter(l => l.author === proposer).map(l => l.timestamp).sort();
      if (own[0] !== undefined) votes.push({ did: proposer, at: own[0] });
    }
    const p = this.propOf(proposal, 'acceptedBy');
    for (const l of getterRows(p !== undefined ? this.linksOf(proposal, p) : [], p?.getter)) {
      const did = decodeLiteral(l.data.target);
      if (typeof did === 'string') votes.push({ did, at: l.timestamp });
    }
    return votes;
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

  /** The voters FROM_ROLE admits (all of them without a role). */
  private eligibleVoters(
    rule: { n: number; fromRole?: unknown } | undefined,
    voters: string[], base: string | undefined, instanceUri: string,
  ): string[] {
    if (rule?.fromRole === undefined) return voters;
    // `fromRole` decodes off the def as its JSON string
    const role = typeof rule.fromRole === 'string'
      ? JSON.parse(rule.fromRole) : rule.fromRole;
    const members = this.roleMembers(role, base, instanceUri);
    return voters.filter(v => members.has(v));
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
    if (stored === undefined) throw this.catalogueError(flowUri);
    const current = this.deriveState(inst)?.state ?? '';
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

  /** Did `proposal` fire on its mint/accept? — the fold took the edge
   *  with this proposal among its counted atoms, and the run stands on
   *  its target. */
  private firedOutcome(
    _stored: StoredFakeFlow, inst: FakeInstance, proposalUri: string,
    from: string, to: string,
  ): FlowFireOutcome | undefined {
    const d = this.deriveState(inst);
    if (d === undefined || d.state !== to) return undefined;
    const edge = d.settled.find(e =>
      e.fromState === from && e.toState === to && e.atomUris.includes(proposalUri));
    if (edge === undefined) return undefined;
    return {
      instanceUri: inst.id, fromState: from, toState: to,
      voters: edge.voters, contributingProposalUris: edge.atomUris,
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
    if (stored === undefined) throw this.catalogueError(flowUri);
    const outcome = this.firedOutcome(stored, inst, proposalUri,
      this.propLinkValue(proposal, 'fromState') ?? '',
      this.propLinkValue(proposal, 'toState') ?? '');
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
      const d = this.deriveState(inst);
      // FlowStateEntry.currentState (PerspectiveProxy.ts L452): null =
      // seeded at mint, not derived yet — the run stands at its flow's
      // first state. A flow this agent cannot read was never derived
      // here — the entry is missing, the same signal.
      if (d === undefined) continue;
      out.push({
        instance: inst.id,
        currentState: d.fired ? d.state : null,
        derivedAt: this.now(),
      });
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
  PerspectiveHandleLike, Ad4mLink,
} from '../src/port.js';

/** Which agent's node holds a perspective handle: a home lists only its own. */
const owners = new WeakMap<PerspectiveHandleLike, string>();
/** Public profiles (the agent language), per SharedFake. */
const profiles = new WeakMap<SharedFake, Map<string, Ad4mLink[]>>();

export class FakeHome implements Ad4mAgentPort, Ad4mPerspectivesPort, Ad4mNeighbourhoodsPort {
  constructor(
    private readonly did: string,
    private readonly shared: SharedFake,
  ) {}

  async me(): Promise<{ did: string; perspective: { links: { data: Ad4mLink }[] } }> {
    return { did: this.did, perspective: { links: (profiles.get(this.shared)?.get(this.did) ?? []).map(data => ({ data })) } };
  }

  /** The agent language: every agent's public perspective, per SharedFake. */
  async byDID(did: string): Promise<{ did: string; perspective: { links: { data: Ad4mLink }[] } } | null> {
    const links = profiles.get(this.shared)?.get(did);
    return links === undefined ? null : { did, perspective: { links: links.map(data => ({ data })) } };
  }

  async updatePublicPerspective(perspective: { links: Ad4mLink[] }): Promise<void> {
    let byAgent = profiles.get(this.shared);
    if (byAgent === undefined) profiles.set(this.shared, byAgent = new Map());
    byAgent.set(this.did, perspective.links.map(l => ({ ...l })));
  }

  /** The other agents whose homes hold a handle for this perspective's URL. */
  async otherAgents(perspectiveUUID: string): Promise<string[]> {
    const url = this.shared.perspectives.get(perspectiveUUID)?.sharedUrl;
    if (url === undefined) return [];
    const out = new Set<string>();
    for (const h of this.shared.perspectives.values()) {
      const owner = owners.get(h);
      if (h.sharedUrl === url && owner !== undefined && owner !== this.did) out.add(owner);
    }
    return [...out].sort();
  }

  private mine(h: PerspectiveHandleLike | undefined): boolean {
    return h !== undefined && (owners.get(h) ?? this.did) === this.did;
  }

  async all(): Promise<PerspectiveHandleLike[]> {
    return [...this.shared.perspectives.values()].filter(h => this.mine(h));
  }

  async byUUID(uuid: string): Promise<PerspectiveHandleLike | null> {
    const h = this.shared.perspectives.get(uuid);
    return this.mine(h) ? h! : null;
  }

  async add(name: string): Promise<PerspectiveHandleLike> {
    const handle = { uuid: `persp-${++this.shared.nhCounter}`, name };
    owners.set(handle, this.did);
    this.shared.perspectives.set(handle.uuid, handle);
    return handle;
  }

  async remove(uuid: string): Promise<PerspectiveHandleLike | null> {
    const h = this.shared.perspectives.get(uuid);
    if (h === undefined || !this.mine(h)) return null;
    this.shared.perspectives.delete(uuid);
    if (h.sharedUrl !== undefined) this.shared.neighbourhoods.delete(h.sharedUrl);
    return h;
  }

  async joinFromUrl(url: string): Promise<PerspectiveHandleLike> {
    if (!this.shared.neighbourhoods.has(url)) {
      throw new PortError({ kind: 'neighbourhoodNotFound' }, `no neighbourhood ${url}`);
    }
    const handle = { uuid: `persp-${++this.shared.nhCounter}`, sharedUrl: url };
    owners.set(handle, this.did);
    this.shared.perspectives.set(handle.uuid, handle);
    return handle;
  }

  async publishFromPerspective(
    perspectiveUUID: string, _linkLanguage: string, _meta: PerspectiveUnsignedInput,
  ): Promise<string> {
    const h = this.shared.perspectives.get(perspectiveUUID);
    if (h === undefined || !this.mine(h)) {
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
    // link_author.rs L241-288: an author condition is `{not}` or
    // `{contains}` — anything else the leaf cannot answer and the
    // post-hydration filter fails closed on (`matches_ops`: author → false)
    const c = cond as Record<string, unknown>;
    const keys = Object.keys(c);
    if (keys.length === 0 || keys.some(k => k !== 'not' && k !== 'contains')) return false;
    if (c.not !== undefined) {
      const ns = Array.isArray(c.not) ? c.not : [c.not];
      if (!ns.every(x => typeof x === 'string')) return false;
      if (author !== undefined && ns.includes(author)) return false;
    }
    if (c.contains !== undefined) {
      if (typeof c.contains !== 'string') return false;
      if (!(author?.includes(c.contains) ?? false)) return false;
    }
    return true;
  }
  return false;
}

// ---- the executor's where evaluation, mirrored ----

/** `WhereOps`'s serde surface (model_query/types.rs L28-65):
 *  `deny_unknown_fields` + typed operands — `lt/lte/gt/gte` f64-or-null,
 *  `between` exactly `[f64,f64]`-or-null, `some`/`none` clause-objects-or-
 *  null, `not`/`contains`/`eq`/`author` any JSON. A condition object that
 *  fails any of these falls through to `SubClause` — which under a
 *  property or an instance key matches nothing. */
function isWhereOpsShape(cond: unknown): boolean {
  if (cond === null || typeof cond !== 'object' || Array.isArray(cond)) return false;
  for (const [k, v] of Object.entries(cond)) {
    switch (k) {
      case 'not': case 'contains': case 'eq': case 'author':
        break;
      case 'lt': case 'lte': case 'gt': case 'gte':
        if (v !== null && typeof v !== 'number') return false;
        break;
      case 'between':
        if (v !== null && !(Array.isArray(v) && v.length === 2
          && typeof v[0] === 'number' && typeof v[1] === 'number')) return false;
        break;
      case 'some': case 'none':
        if (v !== null && (typeof v !== 'object' || Array.isArray(v))) return false;
        break;
      default:
        return false;
    }
  }
  return true;
}

/** `to_f64` (utils.rs L280): numbers; numeric strings (strict — the
 *  whole string parses, like Rust's `f64::from_str`); RFC 3339 strings
 *  to epoch ms. Everything else is not a number. */
function toF64(v: TreeValue | undefined): number | undefined {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string' || v.trim() === '') return undefined;
  const n = Number(v);
  if (!Number.isNaN(n)) return n;
  if (/^\d{4}-\d{2}-\d{2}[Tt ]/.test(v)) {
    const ms = Date.parse(v);
    if (!Number.isNaN(ms)) return ms;
  }
  return undefined;
}

/** `xsd:double` — the compiled leaf's coercion: numbers and numeric
 *  strings only. RFC 3339 does NOT cast (an ISO string under a numeric
 *  op leaves the value unbound — the row drops). */
function strictNum(v: TreeValue | undefined): number | undefined {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string' || v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isNaN(n) ? undefined : n;
}

/** Typed equality the executor's value arms use: strings compare as
 *  strings, numbers through `to_f64` (which also reaches ISO strings and
 *  numeric-looking strings — the timestamp-vs-epoch-ms crossing), bools
 *  and null strictly. */
function condValEq(v: TreeValue | undefined, c: TreeValue | undefined): boolean {
  if (typeof v === 'string' && typeof c === 'string') return v === c;
  if (typeof c === 'number') {
    const n = toF64(v);
    return n !== undefined && Math.abs(n - c) < Number.EPSILON;
  }
  return v === c;
}

/** A link-typed property (`is_relation`, shape.rs L283): declared with
 *  `relationKind`, a `class`, or a `targetClassName`. Quantifiers and
 *  relation hydration exist only on these. */
function isRelationProp(p: PropertyShapeJson): boolean {
  return p.relation_kind !== undefined || p.class !== undefined || p.target_class_name !== undefined;
}

/** `is_collection` (shape.rs L299): every relation, plus a scalar marked
 *  `CollectionShape` — the only props `add`/`remove` may target. */
function isCollectionProp(p: PropertyShapeJson): boolean {
  return isRelationProp(p) || p.collection === true;
}

/** A flow `ModelQuery`'s `PropertyCondition` (SHACLFlow.ts L32-39):
 *  shorthand / `{equals}` / `{in: one_of}` — substituted into the where
 *  the evaluator compiles. `{exists}`/`{matches}` BAIL at
 *  `where_condition` (flow_evaluator.rs L596 — "not supported by
 *  model_query"), so a guard carrying them errors rather than
 *  mis-answering; anything else malformed bails the same way. */
function propertyConditionToWhere(cond: unknown): unknown {
  if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
    const keys = Object.keys(cond);
    const o = cond as Record<string, unknown>;
    if (keys.length === 1 && 'equals' in o) return o.equals;
    if (keys.length === 1 && 'in' in o) return o.in;
    throw new PortError(
      { kind: 'invalidQuery' },
      'PropertyCondition supports equals/in/shorthand only (exists/matches are not supported by model_query)');
  }
  return cond;
}

/** `required_triples` (subject_classes_of.rs L170): a flag with a fixed
 *  value contributes `(predicate, value)`; a required non-getter
 *  property contributes `(predicate, presence)`. Abstract shapes are
 *  not subject classes; a class with no required triples matches every
 *  URI — the executor drops it as "the absence of an answer". */
function requiredTriples(json: ShapeJson): { path: string; value?: string }[] | undefined {
  if (json.abstract === true) return undefined;
  const out: { path: string; value?: string }[] = [];
  for (const p of json.properties) {
    if (p.has_value !== undefined && (p.min_count ?? 0) >= 1) {
      out.push({ path: p.path, value: p.has_value });
    } else if ((p.min_count ?? 0) >= 1 && p.getter === undefined) {
      out.push({ path: p.path });
    }
  }
  return out;
}

/** The flow classes' `acceptedBy`/`proposer` getters
 *  (FlowModels.ts L34-44): a link on the predicate counts only when it
 *  is signed by the DID it names — `author == target && proof.valid`.
 *  The hydrated VALUE is getter-filtered; the `__links` rows are not —
 *  a forged self-naming vote reads back in `__links` exactly as on the
 *  executor. */
const SELF_AUTHORSHIP_GETTER = 'ad4m://getter/self-authorship';
function getterRows(rows: FakeLink[], getter: string | undefined): FakeLink[] {
  if (getter !== SELF_AUTHORSHIP_GETTER) return rows;
  return rows.filter(l =>
    l.proof.valid === true && l.author === decodeLiteral(l.data.target));
}

/** Test helper: write a link the regular calls could not produce —
 *  e.g. a vote naming a DID its author does not control, or a link
 *  whose signature the store judged invalid. `__links` surfaces it
 *  raw; the getters and the adapter must gate on it. */
export function injectLink(
  shared: SharedFake, instanceId: string, predicate: string,
  author: string, target: string,
  opts?: { valid?: boolean; timestamp?: string },
): void {
  const inst = shared.instances.get(instanceId);
  if (inst === undefined) throw new Error(`no instance ${instanceId}`);
  const valid = opts?.valid ?? true;
  inst.links.push({
    author, timestamp: opts?.timestamp ?? new Date().toISOString(),
    data: { source: instanceId, predicate, target },
    proof: { key: 'fake', signature: 'fake', valid, invalid: !valid },
    status: null,
  });
}

function stableHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
