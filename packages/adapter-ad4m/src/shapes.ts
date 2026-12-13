/**
 * shapes.ts — SHAPE definition trees ↔ `ShapeJson` (what
 * `perspective.registerShapes` takes and `perspective.shapes` answers),
 * and the shape catalog the translators resolve symbols against.
 *
 * Namespace: spec shapes carry no URI; the adapter mints predicate and
 * class URIs under a configurable namespace (default `spec://`) —
 * `Task` → `spec://Task`, field `title` → `spec://title`.
 *
 * `shapeJsonToShapeDef` is a best-effort inverse for shapes the adapter did not
 * install (a shared perspective may already carry SDNA); fields with no
 * spec equivalent are dropped rather than invented (see GAPS.md).
 */

import {
  type Tree, type TreeValue, t, child, children, get, refusal,
  SD, FIELD_TYPES, READ_RULES, symbolName,
} from '@ad4m-spec/core';
import type { ShapeJson, PropertyShapeJson } from './port.js';

// ---- literals ----

/** Encode a spec scalar the way the executor stores a property value. */
export function encodeLiteral(v: TreeValue): string {
  if (v === null || v === undefined) return 'literal:json:null';
  if (typeof v === 'boolean') return `literal:boolean:${v}`;
  if (typeof v === 'number') return `literal:number:${v}`;
  return `literal:string:${encodeURIComponent(v)}`;
}

/** Decode a `literal:*` link target; non-literal targets pass through. */
export function decodeLiteral(target: string): TreeValue {
  if (typeof target !== 'string' || !target.startsWith('literal:')) return target;
  const body = target.slice('literal:'.length);
  if (body === 'true') return true;
  if (body === 'false') return false;
  if (body.startsWith('number:')) return parseFloat(body.slice(7));
  if (body.startsWith('boolean:')) return body.slice(8) === 'true';
  if (body.startsWith('json:')) return JSON.parse(decodeURIComponent(body.slice(5)));
  if (body.startsWith('string:')) return decodeURIComponent(body.slice(7));
  return target;
}

// ---- namespaces ----

/** `spec://Task` → `Task`; also handles `ns:Local` and `ns#Local`. */
export function localName(uri: string): string {
  const hash = uri.lastIndexOf('#');
  if (hash !== -1) return uri.slice(hash + 1);
  const slash = uri.lastIndexOf('/');
  if (slash !== -1 && slash < uri.length - 1) return uri.slice(slash + 1);
  const colon = uri.indexOf(':');
  if (colon !== -1) return uri.slice(colon + 1);
  return uri;
}

/** ORDERED → an adapter-owned order statement next to the relation: a
 *  single-valued string property `<rel>__order` holding the member list
 *  as JSON, written on every write to the relation and applied on read.
 *  The executor's own CRDT collection ordering (`ordering: linkedList`)
 *  does not keep a whole-list `set`'s order through `mutate` today
 *  (GAPS.md), so the adapter does not declare it. */
export const ORDER_SUFFIX = '__order';
export const orderPropName = (relation: string): string => `${relation}${ORDER_SUFFIX}`;

/** Is `p` the hidden order statement of a relation in `props`? */
export function isOrderProperty(p: PropertyShapeJson, props: PropertyShapeJson[]): boolean {
  if (p.name === undefined || !p.name.endsWith(ORDER_SUFFIX)) return false;
  const rel = p.name.slice(0, -ORDER_SUFFIX.length);
  return props.some(q => q.name === rel && q !== p);
}

/** Members in stored order: those `order` names first, in its order, then
 *  the rest in the order they came. `order` is the JSON the order
 *  statement holds (or undefined). */
export function applyOrder<T>(members: T[], order: unknown, key: (m: T) => string = m => String(m)): T[] {
  let list: unknown;
  try { list = typeof order === 'string' ? JSON.parse(order) : order; } catch { return members; }
  if (!Array.isArray(list)) return members;
  const pos = new Map<string, number>();
  list.forEach((m, i) => { if (typeof m === 'string' && !pos.has(m)) pos.set(m, i); });
  return members
    .map((m, i) => ({ m, i, p: pos.get(key(m)) }))
    .sort((a, b) => (a.p ?? Infinity) - (b.p ?? Infinity) || a.i - b.i)
    .map(x => x.m);
}

/** The executor names a class by its target class's local name
 *  (`we://root` → `root`, shacl_parser `class_name_of`) and refuses a
 *  shape whose URI does not end with `<class>Shape`. A spec NAME that
 *  differs from that wire name rides in front, after `__`
 *  (`spec://AgentSettings__rootShape`), so DESCRIBE can recover it. */
export function shapeUri(namespace: string, name: string, wire: string): string {
  return name === wire ? `${namespace}${name}Shape` : `${namespace}${name}__${wire}Shape`;
}

/** Inverse of `shapeUri`: the spec NAME a shape URI carries. */
export function specNameFromShapeUri(uri: string): string {
  return localName(uri).replace(/Shape$/, '').split('__')[0];
}

const TYPE_DATATYPE: Record<string, string> = {
  string: 'xsd://string',
  integer: 'xsd://integer',
  float: 'xsd://decimal',
  boolean: 'xsd://boolean',
};

const DATATYPE_TYPE: Record<string, string> = {
  'xsd://string': 'string',
  'xsd:string': 'string',
  'xsd://integer': 'integer',
  'xsd:integer': 'integer',
  'xsd://decimal': 'float',
  'xsd:decimal': 'float',
  'xsd://double': 'float',
  'xsd:double': 'float',
  'xsd://float': 'float',
  'xsd:float': 'float',
  'xsd://boolean': 'boolean',
  'xsd:boolean': 'boolean',
};

// ---- SHAPE tree -> ShapeJson ----

/** The type flag every adapter-registered shape carries (see
 *  `shapeDefToShapeJson`). Internal: never a spec field. */
export const TYPE_FLAG_PREDICATE = 'ad4m://type';
export const TYPE_FLAG_NAME = '__type';

/** A fixed-value flag property (`@Flag`-style): a type marker, not a
 *  user field — dropped from catalogs and DESCRIBE. */
export function isFlagProperty(p: PropertyShapeJson): boolean {
  return p.has_value !== undefined;
}

/**
 * Translate a SHAPE definition tree into the `ShapeJson`
 * `perspective.registerShapes` stores. Returns the tree itself on
 * `null` — impossible here since validation happens in `entryFromDef`.
 */
export function shapeDefToShapeJson(def: Tree, namespace = 'spec://'): ShapeJson {
  const name = get(def, SD.NAME) as string;
  const properties: PropertyShapeJson[] = [];

  for (const p of children(def, SD.PROPERTY)) {
    const n = get(p, SD.NAME) as string;
    const ty = get(p, SD.TYPE) as string;
    const path = (get(p, SD.PREDICATE) as string | undefined) ?? `${namespace}${n}`;
    const prop: PropertyShapeJson = {
      name: n,
      path,
      max_count: 1,
      writable: true,
      setter: [{ action: 'setSingleTarget', source: 'this', predicate: path, target: 'value' }],
    };
    if (child(p, SD.REQUIRED) !== undefined) prop.min_count = 1;
    if (ty === 'address') {
      prop.node_kind = 'IRI';
    } else {
      prop.node_kind = 'Literal';
      prop.datatype = TYPE_DATATYPE[ty] ?? `xsd://${ty}`;
    }
    const via = get(p, SD.RESOLVE_VIA);
    if (typeof via === 'string') prop.resolve_language = via === 'literal' ? 'literal' : via;
    properties.push(prop);
  }

  for (const r of children(def, SD.RELATION)) {
    const n = get(r, SD.NAME) as string;
    const m = get(r, SD.SHAPE) as string | undefined;
    const many = child(r, SD.MANY) !== undefined;
    const ordered = many && child(r, SD.ORDERED) !== undefined;
    const path = (get(r, SD.PREDICATE) as string | undefined) ?? `${namespace}${n}`;
    const prop: PropertyShapeJson = {
      name: n,
      path,
      node_kind: 'IRI',
      relation_kind: many ? 'hasMany' : 'hasOne',
      collection: many || undefined,
      ...(m !== undefined
        ? { target_class_name: m, class: shapeUri(namespace, m, m) }
        : {}),
      writable: true,
    };
    if (many) {
      prop.adder = [{ action: 'addLink', source: 'this', predicate: path, target: 'value' }];
      prop.remover = [{ action: 'removeLink', source: 'this', predicate: path, target: 'value' }];
    } else {
      prop.max_count = 1;
      prop.setter = [{ action: 'setSingleTarget', source: 'this', predicate: path, target: 'value' }];
    }
    properties.push(prop);
    if (ordered) {
      const op = `${path}${ORDER_SUFFIX}`;
      properties.push({
        name: orderPropName(n), path: op, max_count: 1, writable: true,
        node_kind: 'Literal', datatype: 'xsd://string',
        setter: [{ action: 'setSingleTarget', source: 'this', predicate: op, target: 'value' }],
      });
    }
  }

  const targetClass = (get(def, SD.CLASS) as string | undefined) ?? `${namespace}${name}`;
  const wire = get(def, SD.CLASS) !== undefined ? localName(targetClass) : name;
  // Class membership on the executor is structural (subject_classes_of.rs):
  // a class with no required triples never matches, so a shape with no
  // REQUIRED field could never be resolved back from an instance. Give
  // every shape a fixed-value type flag, the way AD4M's `@Flag` does it:
  // a `has_value` + `min_count 1` property, written by the constructor.
  properties.unshift({
    name: TYPE_FLAG_NAME,
    path: TYPE_FLAG_PREDICATE,
    has_value: targetClass,
    min_count: 1,
    max_count: 1,
    node_kind: 'IRI',
    writable: false,
  });
  const shape: ShapeJson = {
    node_shape_uri: shapeUri(namespace, name, wire),
    target_class: targetClass,
    properties,
    constructor_actions: [
      { action: 'addLink', source: 'this', predicate: TYPE_FLAG_PREDICATE, target: targetClass },
    ],
    destructor_actions: [],
  };
  const hint = get(def, SD.INTERPRETATION_HINT);
  if (typeof hint === 'string') shape.interpretation_hint = hint;
  return shape;
}

// ---- ShapeJson -> SHAPE tree ----

/**
 * Reconstruct a SHAPE definition tree from a registered `ShapeJson`
 * (for DESCRIBE of shapes this adapter did not install). Fields a spec
 * SHAPE cannot say (flags, options, getters, ordering, transforms…) are
 * dropped — see GAPS.md.
 */
export function shapeJsonToShapeDef(shape: ShapeJson): Tree {
  // The spec NAME survives a bound CLASS best through node_shape_uri
  // (`spec://SpaceShape` → `Space`); the target class only carries its
  // local name (`we://space` → `space`).
  const uriName = typeof shape.node_shape_uri === 'string'
    ? specNameFromShapeUri(shape.node_shape_uri) : '';
  const name = uriName !== '' && uriName !== shape.node_shape_uri
    ? uriName : localName(shape.target_class);
  const kids: Tree[] = [t(SD.NAME, name)];
  if (typeof shape.target_class === 'string') kids.push(t(SD.CLASS, shape.target_class));
  const all = shape.properties ?? [];
  for (const p of all) {
    if (p.name === undefined || isFlagProperty(p) || isOrderProperty(p, all)) continue;
    if (p.relation_kind !== undefined || (p.node_kind === 'IRI' && (p.class !== undefined || p.target_class_name !== undefined))) {
      const kids2: Tree[] = [t(SD.NAME, p.name)];
      const shape = p.class !== undefined ? specNameFromShapeUri(p.class) : p.target_class_name;
      if (shape !== undefined) kids2.push(t(SD.SHAPE, shape));
      if (p.collection === true || p.relation_kind === 'hasMany' || p.relation_kind === 'belongsToMany') {
        kids2.push(t(SD.MANY));
        if (all.some(q => q.name === orderPropName(p.name!))) kids2.push(t(SD.ORDERED));
      }
      if (typeof p.path === 'string') kids2.push(t(SD.PREDICATE, p.path));
      kids.push(t(SD.RELATION, undefined, ...kids2));
    } else {
      const kids2: Tree[] = [t(SD.NAME, p.name)];
      kids2.push(t(SD.TYPE, p.node_kind === 'IRI' ? 'address' : (DATATYPE_TYPE[p.datatype ?? ''] ?? p.datatype ?? 'string')));
      if ((p.min_count ?? 0) >= 1) kids2.push(t(SD.REQUIRED));
      if (typeof p.resolve_language === 'string') kids2.push(t(SD.RESOLVE_VIA, p.resolve_language));
      if (typeof p.path === 'string') kids2.push(t(SD.PREDICATE, p.path));
      kids.push(t(SD.PROPERTY, undefined, ...kids2));
    }
  }
  if (typeof shape.interpretation_hint === 'string') {
    kids.push(t(SD.INTERPRETATION_HINT, shape.interpretation_hint));
  }
  return t(SD.SHAPE, undefined, ...kids);
}

// ---- the catalog ----

export interface FieldMeta {
  symbol: string;
  name: string;
  kind: 'property' | 'relation';
  type?: string;
  required: boolean;
  many: boolean;
  /** Relation target shape name, when declared. */
  target?: string;
  /** RELATION … ORDERED: an order statement rides next to it. */
  ordered?: boolean;
}

export interface ShapeEntry {
  /** The spec NAME (`SHAPE ( NAME "Space" )`). */
  name: string;
  /** The class name the executor answers to — `localName` of the bound
   *  `CLASS` IRI, or `name` when unbound (`we://space` → `space`). */
  wireName: string;
  symbol: string;
  fields: Map<string, FieldMeta>;
  required: Set<string>;
  /** The original SHAPE def, when this adapter installed it. */
  def?: Tree;
}

/**
 * The shapes the adapter knows: installed through it, or discovered via
 * `perspective.shapes()`. Keyed by instance-root symbol (`TASK`).
 */
export class ShapeCatalog {
  readonly shapes = new Map<string, ShapeEntry>();
  /** Entries by the class name the store reports for their instances
   *  (`wireName`): `resolveClass` hands back `localName(class IRI)`
   *  (`we://collection_block` → `collection_block`), which is not the
   *  spec symbol (`COLLECTIONBLOCK`) — look it up here. */
  private byWire = new Map<string, ShapeEntry>();

  /** Validate a SHAPE definition tree and register it.
   *  Returns a REFUSAL tree (symbol REFUSAL) on bad input. */
  addDef(def: Tree): Tree | undefined {
    const name = get(def, SD.NAME);
    if (typeof name === 'string' && this.shapes.has(symbolName(name))) {
      return refusal('invalid', 'CREATE/SHAPE', `shape '${name}' already installed`);
    }
    const entry = entryFromDef(def);
    if (entry.symbol === 'REFUSAL') return entry;
    const e = entry as ShapeEntry;
    this.shapes.set(e.symbol, e);
    this.byWire.set(e.wireName, e);
    return undefined;
  }

  /** Register a discovered shape (`perspective.shapes` answer). */
  addShape(shape: ShapeJson): ShapeEntry {
    const wire = localName(shape.target_class);
    const name = typeof shape.node_shape_uri === 'string'
      && specNameFromShapeUri(shape.node_shape_uri) !== '' ? specNameFromShapeUri(shape.node_shape_uri) : wire;
    const symbol = symbolName(name);
    const known = this.shapes.get(symbol);
    if (known !== undefined) return known;
    const fields = new Map<string, FieldMeta>();
    const required = new Set<string>();
    const all = shape.properties ?? [];
    for (const p of all) {
      if (p.name === undefined || isFlagProperty(p) || isOrderProperty(p, all)) continue;
      const sym = symbolName(p.name);
      const isRelation = p.relation_kind !== undefined
        || (p.node_kind === 'IRI' && (p.class !== undefined || p.target_class_name !== undefined));
      const req = (p.min_count ?? 0) >= 1;
      fields.set(sym, {
        symbol: sym, name: p.name,
        kind: isRelation ? 'relation' : 'property',
        type: isRelation ? 'address' : (DATATYPE_TYPE[p.datatype ?? ''] ?? 'string'),
        required: req,
        many: p.collection === true || p.relation_kind === 'hasMany' || p.relation_kind === 'belongsToMany',
        target: p.class !== undefined ? specNameFromShapeUri(p.class) : p.target_class_name,
        ...(all.some(q => q.name === orderPropName(p.name!)) ? { ordered: true } : {}),
      });
      if (req) required.add(sym);
    }
    const entry = { name, wireName: wire, symbol, fields, required };
    this.shapes.set(symbol, entry);
    this.byWire.set(wire, entry);
    return entry;
  }

  get(symbol: string): ShapeEntry | undefined {
    return this.shapes.get(symbol);
  }

  /** An entry by spec symbol OR by the wire class name its instances
   *  report (`collection_block` finds the `CollectionBlock` entry). */
  resolve(classish: string): ShapeEntry | undefined {
    return this.shapes.get(symbolName(localName(classish)))
      ?? this.byWire.get(localName(classish));
  }

  /** The spec NAME behind a wire class name or a class IRI —
   *  `localName`'d first, so `we://space`, `space` and `spec://Task`
   *  all resolve through the catalog's keys. */
  specNameOf(classish: string): string {
    return this.resolve(classish)?.name ?? localName(classish);
  }

  /** Field meta for a symbol on a shape. */
  field(shape: ShapeEntry, symbol: string): FieldMeta | undefined {
    return shape.fields.get(symbol);
  }

  /** All symbols for DESCRIBE's SYMBOL_TABLE (install order). */
  symbols(): string[] {
    return [...this.shapes.values()].flatMap(m => [m.symbol, ...m.fields.keys()]);
  }
}

/** Validate a SHAPE definition tree without touching a catalog.
 *  Returns the entry, or a REFUSAL tree (symbol 'REFUSAL'). */
export function entryFromDef(def: Tree): ShapeEntry | Tree {
  const name = get(def, SD.NAME);
  if (typeof name !== 'string') {
    return refusal('invalid', 'SHAPE/NAME', 'SHAPE definition needs a NAME');
  }
  const symbol = symbolName(name);
  const classIri = get(def, SD.CLASS);
  const wireName = typeof classIri === 'string' ? localName(classIri) : name;
  const fields = new Map<string, FieldMeta>();
  const required = new Set<string>();
  for (const c of def.children ?? []) {
    if (c.symbol === SD.NAME || c.symbol === SD.INTERPRETATION_HINT) continue;
    if (c.symbol === SD.CLASS) {
      if (typeof c.value !== 'string') {
        return refusal('invalid', 'SHAPE/CLASS', 'CLASS needs an IRI value');
      }
      continue;
    }
    if (c.symbol === SD.PROPERTY) {
      const n = get(c, SD.NAME);
      const ty = get(c, SD.TYPE);
      if (typeof n !== 'string' || typeof ty !== 'string') {
        return refusal('invalid', 'SHAPE/PROPERTY', 'PROPERTY needs NAME and TYPE');
      }
      if (!FIELD_TYPES.includes(ty)) {
        return refusal('invalid', 'SHAPE/PROPERTY/TYPE', `unknown type '${ty}'`);
      }
      for (const pc of c.children ?? []) {
        if (pc.symbol === SD.READ) {
          const rule = pc.value;
          if (typeof rule !== 'string' || !READ_RULES.includes(rule)) {
            return refusal('invalid', 'SHAPE/PROPERTY/READ',
              `unknown reading rule '${String(rule)}'`);
          }
          if (rule === 'agreement') {
            const nn = get(pc, SD.N);
            if (typeof nn !== 'number' || nn < 1) {
              return refusal('invalid', 'SHAPE/PROPERTY/READ', 'READ agreement needs N >= 1');
            }
          }
        } else if (pc.symbol === SD.WRITABLE_BY && typeof pc.value !== 'string') {
          return refusal('invalid', 'SHAPE/PROPERTY/WRITABLE_BY',
            'WRITABLE_BY needs a provenance clause value');
        }
      }
      const sym = symbolName(n);
      const req = child(c, SD.REQUIRED) !== undefined;
      fields.set(sym, {
        symbol: sym, name: n, kind: 'property', type: ty, required: req,
        many: false,
      });
      if (req) required.add(sym);
      continue;
    }
    if (c.symbol === SD.RELATION) {
      const n = get(c, SD.NAME);
      const m = get(c, SD.SHAPE);
      if (typeof n !== 'string' || (m !== undefined && typeof m !== 'string')) {
        return refusal('invalid', 'SHAPE/RELATION', 'RELATION needs NAME (SHAPE is optional)');
      }
      if (child(c, SD.ORDERED) !== undefined && child(c, SD.MANY) === undefined) {
        return refusal('invalid', 'SHAPE/RELATION/ORDERED', 'ORDERED needs MANY');
      }
      const sym = symbolName(n);
      fields.set(sym, {
        symbol: sym, name: n, kind: 'relation', type: 'address', required: false,
        many: child(c, SD.MANY) !== undefined,
        ...(child(c, SD.ORDERED) !== undefined ? { ordered: true } : {}),
        ...(typeof m === 'string' ? { target: m } : {}),
      });
      continue;
    }
    return refusal('invalid', `SHAPE/${c.symbol}`, 'unknown SHAPE child');
  }
  return { name, wireName, symbol, fields, required, def };
}
