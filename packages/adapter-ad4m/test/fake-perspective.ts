/**
 * fake-perspective.ts — an in-memory `Ad4mPerspectivePort` for the
 * adapter's tests and the conformance suite.
 *
 * It mimics the executor on the calls the adapter uses:
 *   - `registerShapes`/`shapes`: a registry keyed by class local name
 *   - `modelQuery`: instances per class, the `where` subset the adapter
 *     emits (scalars, IN, not/eq/between/lt/lte/gt/gte/contains, author,
 *     some/none with nested clauses, OR/AND/NOT, record keys), order /
 *     limit / offset / count, `links` hydration into `__links`, and the
 *     hydrated fields a real row carries (`id`, `__subjectClass`,
 *     `author`, `timestamp`, `createdAt`, `updatedAt`, prop names)
 *   - `mutate`: validates against shapes (unknown class/property,
 *     required, notFound) and commits all ops or none; ids come back
 *     `mem://<n>` — memory-scope's scheme, so the literal EXPECT hashes
 *     in the shared vectors reproduce (see GAPS.md)
 *   - `subscribe`/`onQueryUpdate`/`disposeQuerySubscription`/
 *     `resyncSubscription`: re-answers after every commit, pushing a
 *     whole-result update — a legal wire form (the diff form is the other)
 *
 * Passing the suite here proves the adapter's translation layer; it says
 * nothing about a real executor.
 */

import type { TreeValue } from '@ad4m-spec/core';
import {
  type Ad4mPerspectivePort, type Ad4mPerspectiveClientPort,
  type MutateOp, type MutateOptions, type PerspectiveMutateResult,
  type RegisterResult, type ShapeJson, type PropertyShapeJson,
  type SHACLShapeLike, type RegisteredShapeLike, type SHACLFlowLike,
  type Subscribed, type QueryUpdate, type QueryLagged,
  type FlowStateEntry, type FlowOutputRef, type FlowProposeResult, type FlowFireOutcome,
} from '../src/port.js';
import { decodeLiteral, localName } from '../src/shapes.js';
import type { ModelQueryJson, WhereClause, WhereOps, FieldCondition } from '../src/query.js';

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

class PortError extends Error {
  constructor(public data: { kind: string; [k: string]: unknown }, message: string) {
    super(message);
  }
}

export interface FakePerspectiveOptions {
  agent?: string;
  /** Every signed link's author (a real executor signs as its agent). */
  linkAuthor?: string;
}

export function createFakePerspective(opts?: FakePerspectiveOptions): Ad4mPerspectivePort {
  return new FakePerspective(opts);
}

export class FakePerspective implements Ad4mPerspectivePort, Ad4mPerspectiveClientPort {
  uuid = 'fake-perspective';
  client: Ad4mPerspectiveClientPort = this;

  private agent: string;
  private seq = 0;
  private instances = new Map<string, FakeInstance>();
  private shapeReg = new Map<string, { json: ShapeJson; hash: string }>();
  private subs = new Map<string, FakeSub>();
  private updateListeners = new Set<(u: QueryUpdate | QueryLagged) => void>();
  private idCounter = 0;
  private subCounter = 0;
  private generation = 0;
  private flowStore = new Map<string, SHACLFlowLike>();

  constructor(opts?: FakePerspectiveOptions) {
    this.agent = opts?.linkAuthor ?? opts?.agent ?? 'did:test:alice';
  }

  private now(): string {
    return new Date(Date.parse('2026-01-01T00:00:00Z') + (++this.seq) * 1000).toISOString();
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
      this.shapeReg.set(name, { json, hash });
      written.push(name);
    }
    return { unchanged: [], written, generation: ++this.generation };
  }

  async shapes(names?: string[]): Promise<RegisteredShapeLike[]> {
    const out: RegisteredShapeLike[] = [];
    for (const [name, entry] of this.shapeReg) {
      if (names !== undefined && !names.includes(name)) continue;
      const json = entry.json;
      out.push({ name, shape: { toJSON: () => json }, hash: entry.hash });
    }
    return out;
  }

  async subjectClassesOf(uris: string[]): Promise<Record<string, string[]>> {
    const out: Record<string, string[]> = {};
    for (const u of uris) {
      const inst = this.instances.get(u);
      if (inst) out[u] = [inst.classIri];
    }
    return out;
  }

  // ---- modelQuery ----

  async modelQuery(
    className: string | string[], queryJson: string,
  ): Promise<{ instances: any[]; totalCount?: number; nextCursor?: string }> {
    const names = Array.isArray(className) ? className : [className];
    const iris: string[] = [];
    for (const n of names) {
      const iri = this.shapeReg.get(n)?.json.target_class;
      if (iri === undefined) {
        throw new PortError(
          { kind: 'unknownClass', class_name: n, registered: [...this.shapeReg.keys()] },
          `UnknownClass ${n}`);
      }
      iris.push(iri);
    }
    const query = JSON.parse(queryJson) as ModelQueryJson;
    let list = [...this.instances.values()].filter(i => iris.includes(i.classIri));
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
    const shape = this.shapeReg.get(localName(inst.classIri))?.json;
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
   *  target instance). */
  private matchProp(inst: FakeInstance, prop: PropertyShapeJson, cond: FieldCondition): boolean {
    const rows = this.linksOf(inst, prop);
    if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
      const ops = cond as WhereOps;
      const keys = Object.keys(ops);
      if (keys.length === 0) return true;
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
      const target = this.instances.get(row.data.target);
      if (target === undefined) return false;
      // executor declines when the relation has no resolvable target shape
      const shape = this.shapeReg.get(localName(target.classIri));
      if (shape === undefined) return false;
      if (!this.matchesWhere(target, inner)) return false;
    }
    return true;
  }

  private valueOpsSatisfy(v: TreeValue, ops: WhereOps, _row: FakeLink | undefined): boolean {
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
    const shape = this.shapeReg.get(localName(inst.classIri))?.json;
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
    // validate + stage against a shadow, then commit — all or nothing
    const staged = new Map<string, FakeInstance>(
      [...this.instances.entries()].map(([k, v]) => [k, { ...v, links: [...v.links] }]));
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
    this.instances = staged;
    this.fireSubscriptions();
    return { ids };
  }

  private applyOp(instances: Map<string, FakeInstance>, op: MutateOp): string {
    if (op.op === 'create') return this.applyCreate(instances, op);
    if (op.op === 'update') return this.applyUpdate(instances, op);
    return this.applyDelete(instances, op);
  }

  private shapeEntry(className: string): { name: string; json: ShapeJson } {
    const e = this.shapeReg.get(className);
    if (e === undefined) {
      throw new PortError(
        { kind: 'unknownClass', class_name: className, registered: [...this.shapeReg.keys()] },
        `UnknownClass ${className}`);
    }
    return { name: className, json: e.json };
  }

  private applyCreate(instances: Map<string, FakeInstance>, op: Extract<MutateOp, { op: 'create' }>): string {
    const { json: shape } = this.shapeEntry(op.class);
    if (op.id !== undefined && !/^[a-z][a-z0-9+.-]*:/i.test(op.id)) {
      throw new PortError({ kind: 'invalidUri', field: 'id', value: op.id }, `invalid uri ${op.id}`);
    }
    const id = op.id ?? `mem://${++this.idCounter}`;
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
      throw new PortError({ kind: 'notSupported' }, 'the fake answers model queries only');
    }
    const subscriptionId = `sub-${++this.subCounter}`;
    this.subs.set(subscriptionId, { query, revision: 0 });
    const result = await this.modelQuery(query.className, query.queryJson);
    return { subscriptionId, result, revision: 0 };
  }

  onQueryUpdate(cb: (update: QueryUpdate | QueryLagged) => void): () => void {
    this.updateListeners.add(cb);
    return () => this.updateListeners.delete(cb);
  }

  async disposeQuerySubscription(_uuid: string, subscriptionId: string): Promise<boolean> {
    return this.subs.delete(subscriptionId);
  }

  async resyncSubscription(_uuid: string, subscriptionId: string): Promise<{ revision: number; result: unknown }> {
    const sub = this.subs.get(subscriptionId);
    if (sub === undefined) throw new PortError({ kind: 'notFound' }, `no subscription ${subscriptionId}`);
    const result = await this.modelQuery(sub.query.className, sub.query.queryJson);
    return { revision: sub.revision, result };
  }

  private fireSubscriptions(): void {
    for (const [id, sub] of this.subs) {
      void this.modelQuery(sub.query.className, sub.query.queryJson)
        .then(result => {
          sub.revision += 1;
          const update: QueryUpdate = { subscriptionId: id, revision: sub.revision, result };
          for (const l of this.updateListeners) l(update);
        });
    }
  }

  // ---- flows: the adapter refuses them; the fake keeps a shelf ----

  async sdnaFlows(): Promise<string[]> { return [...this.flowStore.keys()]; }
  async getFlow(name: string): Promise<SHACLFlowLike | null> { return this.flowStore.get(name) ?? null; }
  async addFlow(name: string, flow: SHACLFlowLike): Promise<void> { this.flowStore.set(name, flow); }
  async proposeFlowTransition(
    _instanceUri: string, _toState: string, _rationale?: string, _outputs?: FlowOutputRef[],
  ): Promise<FlowProposeResult> {
    return { proposalUri: 'flow://proposal/1', minted: true, recordedVote: true, outcomes: [] };
  }
  async acceptFlowProposal(_proposalUri: string): Promise<FlowFireOutcome[]> { return []; }
  async rejectFlowProposal(_proposalUri: string): Promise<number> { return 0; }
  async flowStates(_instances?: string[]): Promise<FlowStateEntry[]> { return []; }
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
