/**
 * pool.ts — the local link pool.
 *
 * An AD4M perspective is a SET of LinkExpressions. This pool holds the
 * same set — fed by this replica's own commits and by inbound diffs —
 * and rebuilds spec instance trees from it on demand. Rebuild is
 * deterministic: the same link set gives the same trees in whatever
 * order the links arrived, which is the carrier contract ("a scope
 * gives the same answer for the same set").
 *
 * Wire encoding — the adapter-ad4m conventions, so links an executor's
 * mutate writes look the same:
 *
 *   <addr> --ad4m://type--> <class IRI>          type flag (one instance);
 *                                              the flag's author+time is
 *                                              the create's provenance
 *   <addr> --<predicate IRI>--> <literal:*|IRI> a field statement
 *   <addr> --<pred>__order--> literal:string:[…] ORDERED relation members
 *   <class IRI> --spec://shape--> literal:json:<SHAPE def tree>
 *                                              an installed shape def;
 *                                              its source has no type
 *                                              link, so it is no instance
 *
 * What the pool cannot say, it reports instead of hiding: `dropped`
 * lists sources whose links did not fold into a known shape, and
 * `conflicts` lists shape defs that disagree under one name.
 */

import {
  type Tree, type TreeValue, type Provenance,
  symbolName,
} from '@ad4m-spec/core';
import {
  ShapeCatalog, shapeDefToShapeJson, decodeLiteral, localName,
  TYPE_FLAG_PREDICATE, ORDER_SUFFIX, applyOrder,
  type ShapeEntry, type ShapeJson,
} from '@ad4m-spec/adapter-ad4m';
import type { LinkExpression, PerspectiveDiff } from './link-language.js';

/** Installed-shape carrier predicate (bridge convention — the adapter
 *  registers shapes out-of-band; on links they need a carrier). */
export const SHAPE_DEF_PREDICATE = 'spec://shape';
export const TYPE_PREDICATE = TYPE_FLAG_PREDICATE;

/** A stored shape: the catalog entry plus its ShapeJson, whose
 *  `properties[].path` are the field predicate IRIs. */
export interface ShapeRecord {
  entry: ShapeEntry;
  json: ShapeJson;
  def: Tree;
}

export interface PoolRecord {
  address: string;
  tree: Tree;
  /** Deterministic insertion rank — sort by (created time, address). */
  seq: number;
}

/** A link's dedup identity — (author, timestamp, source, predicate,
 *  target): the key AD4M's diff_from_link_language and link-language.js's
 *  memberKey dedup on. `predicate` absent and `predicate: ''` are the
 *  same link. */
export function linkKey(l: LinkExpression): string {
  return JSON.stringify([
    l.author, l.timestamp, l.data.source, l.data.predicate ?? '', l.data.target,
  ]);
}

/** Deterministic order for two links of one source — arrival order is
 *  replica-local and must never leak into answers. */
function byLinkOrder(a: LinkExpression, b: LinkExpression): number {
  const ka = linkKey(a), kb = linkKey(b);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

/** Provenance of a spec statement = the link's own author/time/proof,
 *  kept as delivered. A link with an empty `proof` object is unsigned. */
export function linkProvenance(l: LinkExpression): Provenance {
  const prov: Provenance = { author: l.author, time: l.timestamp };
  const p = l.proof;
  if (p !== undefined && p !== null && ((p.signature ?? '') !== '' || (p.key ?? '') !== '')) {
    prov.proof = {
      key: p.key ?? '', signature: p.signature ?? '',
      ...(p.anchor !== undefined ? { anchor: p.anchor } : {}),
    };
  }
  return prov;
}

export class LinkPool {
  /** linkKey -> link — the whole set this replica knows. */
  readonly links = new Map<string, LinkExpression>();
  /** symbol -> installed shape (e.g. 'TASK'). */
  readonly shapes = new Map<string, ShapeRecord>();
  /** Class/wire-name resolution shared with the adapter conventions. */
  readonly catalog = new ShapeCatalog();
  /** source addr -> its links (linkKey -> link), kept in step. */
  private readonly bySource = new Map<string, Map<string, LinkExpression>>();
  /** Rebuilt instance trees by address. */
  private readonly trees = new Map<string, Tree>();
  /** Sources that did not fold (unknown class, missing required field,
   *  undeclared predicates) — reported, not hidden. */
  readonly dropped: Array<{ source: string; reason: string }> = [];
  /** Shape defs disagreeing under one symbol — the pool keeps the def
   *  whose def-link sorts first (deterministic across replicas). */
  readonly conflicts: Array<{ symbol: string; kept: string; rejected: string }> = [];

  /** IRI namespace for fresh predicates (matches the adapter default). */
  readonly namespace: string;
  private readonly onShapeInstalled: (def: Tree) => void;

  constructor(
    onShapeInstalled: (def: Tree) => void,
    namespace = 'spec://',
  ) {
    this.onShapeInstalled = onShapeInstalled;
    this.namespace = namespace;
  }

  /** A fresh overlay of the link set for EMIT planning: mutate this, then
   *  `diffAgainst` computes the diff to commit. */
  cloneLinks(): Map<string, LinkExpression> {
    return new Map(this.links);
  }

  /** links `shadow` has that the pool lacks, and the pool has that
   *  `shadow` lacks — the diff an EMIT commits. */
  diffAgainst(shadow: Map<string, LinkExpression>): PerspectiveDiff {
    const additions: LinkExpression[] = [];
    const removals: LinkExpression[] = [];
    for (const [k, l] of shadow) if (!this.links.has(k)) additions.push(l);
    for (const [k, l] of this.links) if (!shadow.has(k)) removals.push(l);
    return { additions, removals };
  }

  /** Apply one inbound or committed diff. Returns the sources whose
   *  instance trees changed (empty for a duplicate diff — twice-is-once). */
  applyDiff(diff: PerspectiveDiff): Set<string> {
    const touched = new Set<string>();
    // shape defs first — an instance of a just-installed shape must see it
    const sorted = [...diff.additions].sort((a, b) =>
      Number(b.data.predicate === SHAPE_DEF_PREDICATE) - Number(a.data.predicate === SHAPE_DEF_PREDICATE));
    for (const l of sorted) {
      const k = linkKey(l);
      if (this.links.has(k)) continue;
      this.links.set(k, l);
      let m = this.bySource.get(l.data.source);
      if (m === undefined) {
        m = new Map();
        this.bySource.set(l.data.source, m);
      }
      m.set(k, l);
      touched.add(l.data.source);
      if (l.data.predicate === SHAPE_DEF_PREDICATE) this.installDef(l);
    }
    for (const l of diff.removals) {
      const k = linkKey(l);
      if (!this.links.delete(k)) continue;
      this.bySource.get(l.data.source)?.delete(k);
      touched.add(l.data.source);
      if (l.data.predicate === SHAPE_DEF_PREDICATE) this.uninstallDef(l);
    }
    for (const source of touched) this.rebuild(source);
    return touched;
  }

  /** A shape-def link arrived: decode and register it. Two def links for
   *  one symbol — keep the first-registered content; record disagreement. */
  /** The def tree a `spec://shape` link carries (`literal:json:` decodes
   *  to the parsed object; a raw JSON string is tolerated). */
  private static defOf(link: LinkExpression): Tree | undefined {
    const decoded = decodeLiteral(link.data.target);
    let def: unknown = decoded;
    if (typeof decoded === 'string') {
      try { def = JSON.parse(decoded); } catch { return undefined; }
    }
    if (def === null || typeof def !== 'object' || typeof (def as Tree).symbol !== 'string') {
      return undefined;
    }
    return def as Tree;
  }

  private installDef(link: LinkExpression): void {
    const def = LinkPool.defOf(link);
    if (def === undefined) return;
    const name = def.children?.find(c => c.symbol === 'NAME')?.value;
    if (typeof name !== 'string') return;
    const sym = symbolName(name);
    const known = this.shapes.get(sym);
    if (known !== undefined) {
      if (JSON.stringify(known.def) !== JSON.stringify(def)) {
        this.conflicts.push({ symbol: sym, kept: JSON.stringify(known.def), rejected: JSON.stringify(def) });
      }
      return;
    }
    const err = this.catalog.addDef(def);
    if (err !== undefined) return; // validation already ran at the writer's
    const entry = this.catalog.get(sym);
    if (entry === undefined) return;
    this.shapes.set(sym, { entry, json: shapeDefToShapeJson(def, this.namespace), def });
    this.onShapeInstalled(def);
    // a source dropped for "unknown class" may now fold
    for (const source of this.bySource.keys()) this.rebuild(source);
  }

  /** A def link removal: recompute the def set from remaining def links;
   *  a shape no def names any more leaves the pool (and DESCRIBE). */
  private uninstallDef(_link: LinkExpression): void {
    const remaining = new Map<string, { def: Tree }>();
    for (const l of this.links.values()) {
      if (l.data.predicate !== SHAPE_DEF_PREDICATE) continue;
      const def = LinkPool.defOf(l);
      if (def === undefined) continue;
      const name = def.children?.find(c => c.symbol === 'NAME')?.value;
      if (typeof name === 'string' && !remaining.has(symbolName(name))) {
        remaining.set(symbolName(name), { def });
      }
    }
    for (const [sym, rec] of [...this.shapes.entries()]) {
      const keep = remaining.get(sym);
      if (keep === undefined) {
        this.shapes.delete(sym);
        this.catalog.shapes.delete(sym);
        continue;
      }
      if (JSON.stringify(keep.def) !== JSON.stringify(rec.def)) {
        this.shapes.set(sym, {
          entry: this.catalog.get(sym) ?? rec.entry,
          json: shapeDefToShapeJson(keep.def, this.namespace),
          def: keep.def,
        });
      }
    }
  }

  /** The shape a type-link target resolves to, or undefined. Guarded by
   *  `shapes` so a def link that left takes the resolution with it. */
  shapeOf(classTarget: string): ShapeRecord | undefined {
    const entry = this.catalog.resolve(localName(classTarget));
    return entry === undefined ? undefined : this.shapes.get(entry.symbol);
  }

  /** Predicate IRI a declared field writes to / reads from. */
  fieldIri(shape: ShapeRecord, fieldSymbol: string): string | undefined {
    const meta = shape.entry.fields.get(fieldSymbol);
    if (meta === undefined) return undefined;
    const prop = (shape.json.properties ?? []).find(p => p.name === meta.name);
    return prop?.path ?? `${this.namespace}${meta.name}`;
  }

  /** Field symbol a predicate IRI maps to on `shape` (`__order` is the
   *  caller's business, before this). */
  fieldOfIri(shape: ShapeRecord, iri: string): string | undefined {
    for (const p of shape.json.properties ?? []) {
      if (p.path !== iri || p.name === undefined) continue;
      const meta = shape.entry.fields.get(symbolName(p.name));
      if (meta !== undefined) return meta.symbol;
    }
    return undefined;
  }

  /** Rebuild the instance tree for one source from its links, or drop it.
   *  Deterministic: sorted children, first-sorting type link. */
  rebuild(source: string): void {
    const group = this.bySource.get(source);
    if (group === undefined) { this.trees.delete(source); return; }
    const typeLinks = [...group.values()]
      .filter(l => l.data.predicate === TYPE_PREDICATE)
      .sort(byLinkOrder);
    if (typeLinks.length === 0) { this.trees.delete(source); return; }
    const shape = this.shapeOf(typeLinks[0].data.target);
    if (shape === undefined) {
      this.trees.delete(source);
      this.noteDropped(source, `unknown class '${typeLinks[0].data.target}'`);
      return;
    }
    const fields: Tree[] = [];
    const orderLinks = new Map<string, LinkExpression>();
    let foreign = 0;
    for (const l of group.values()) {
      const pred = l.data.predicate;
      if (pred === undefined || pred === TYPE_PREDICATE) continue;
      if (pred.endsWith(ORDER_SUFFIX)) {
        const cur = orderLinks.get(pred);
        if (cur === undefined || byLinkOrder(l, cur) < 0) orderLinks.set(pred, l);
        continue;
      }
      const sym = this.fieldOfIri(shape, pred);
      if (sym === undefined) { foreign++; continue; }
      fields.push({
        symbol: sym,
        value: decodeLiteral(l.data.target),
        provenance: linkProvenance(l),
      });
    }
    if (foreign > 0) {
      this.noteDropped(source, `${foreign} link(s) under undeclared predicates not folded`);
    }
    // Children order = the shape's declaration order — the canonical
    // form the same link set rebuilds on every replica. Field write
    // order is a per-replica accident (a late joiner sees a different
    // arrival order) and must not leak into answers; semtrex child
    // sequences match contiguously, so the order is observable.
    // Within one field (a value-set over several authors) links order
    // by (time, author, value, signature) — again replica-invariant.
    const declPos = new Map<string, number>();
    { let i = 0; for (const sym of shape.entry.fields.keys()) declPos.set(sym, i++); }
    fields.sort((a, b) => {
      const pa = declPos.get(a.symbol) ?? Number.MAX_SAFE_INTEGER;
      const pb = declPos.get(b.symbol) ?? Number.MAX_SAFE_INTEGER;
      if (pa !== pb) return pa - pb;
      const ka = JSON.stringify([a.provenance?.time ?? '', a.provenance?.author ?? '',
        a.value ?? null, a.provenance?.proof?.signature ?? '']);
      const kb = JSON.stringify([b.provenance?.time ?? '', b.provenance?.author ?? '',
        b.value ?? null, b.provenance?.proof?.signature ?? '']);
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
    // ORDERED relations: reorder the member statements by the winning
    // `__order` statement (member identity = its target string).
    for (const meta of shape.entry.fields.values()) {
      if (meta.ordered !== true) continue;
      const iri = this.fieldIri(shape, meta.symbol);
      const orderLink = iri === undefined ? undefined : orderLinks.get(`${iri}${ORDER_SUFFIX}`);
      const decoded = orderLink === undefined ? undefined : decodeLiteral(orderLink.data.target);
      const members = fields.filter(f => f.symbol === meta.symbol);
      const sorted = applyOrder(members, decoded, m => String(m.value));
      const rest = fields.filter(f => f.symbol !== meta.symbol);
      fields.length = 0;
      fields.push(...rest, ...sorted);
    }
    // required fields: an incomplete instance is dropped, listed
    for (const req of shape.entry.required) {
      if (!fields.some(f => f.symbol === req)) {
        this.trees.delete(source);
        this.noteDropped(source, `required field '${req}' absent`);
        return;
      }
    }
    this.trees.set(source, {
      symbol: shape.entry.symbol, value: source, children: fields,
      provenance: linkProvenance(typeLinks[0]),
    });
  }

  private noteDropped(source: string, reason: string): void {
    if (!this.dropped.some(d => d.source === source && d.reason === reason)) {
      this.dropped.push({ source, reason });
    }
  }

  /** The pool's instance records, in deterministic order (created time,
   *  then address) — ORDER keys read from these trees. */
  records(): PoolRecord[] {
    const out = [...this.trees.entries()].map(([address, tree]) => ({ address, tree, seq: 0 }));
    out.sort((a, b) => {
      const ta = a.tree.provenance?.time ?? '';
      const tb = b.tree.provenance?.time ?? '';
      return ta === tb ? (a.address < b.address ? -1 : a.address > b.address ? 1 : 0)
        : ta < tb ? -1 : 1;
    });
    out.forEach((r, i) => { r.seq = i; });
    return out;
  }

  /** Tree at `source`, if it folds to a known shape. */
  instance(source: string): Tree | undefined {
    return this.trees.get(source);
  }

  /** `true` when any link names `source` — an address in use even
   *  before (or without) folding to an instance. */
  has(source: string): boolean {
    return this.bySource.has(source);
  }

  /** The class IRI of the instance at `source` (UPDATE/DELETE lookup). */
  classIriOfInstance(source: string): string | undefined {
    const group = this.bySource.get(source);
    if (group === undefined) return undefined;
    const t = [...group.values()].filter(l => l.data.predicate === TYPE_PREDICATE)
      .sort(byLinkOrder)[0];
    return t?.data.target;
  }

  /** Links of one source (shadow planning inspects these). */
  linksOf(source: string): LinkExpression[] {
    return [...(this.bySource.get(source)?.values() ?? [])];
  }

  /** Decode a field link's target into the spec value (IRI relations and
   *  'address'-typed properties stay raw strings). */
  static decodeFieldTarget(meta: { kind: string; type?: string }, target: string): TreeValue {
    if (meta.kind === 'relation' || meta.type === 'address') return target;
    return decodeLiteral(target);
  }
}
