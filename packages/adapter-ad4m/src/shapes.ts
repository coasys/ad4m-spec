/**
 * shapes.ts — MODEL definition trees ↔ `ShapeJson` (what
 * `perspective.registerShapes` takes and `perspective.shapes` answers),
 * and the model catalog the translators resolve symbols against.
 *
 * Namespace: spec models carry no URI; the adapter mints predicate and
 * class URIs under a configurable namespace (default `spec://`) —
 * `Task` → `spec://Task`, field `title` → `spec://title`.
 *
 * `shapeToModel` is a best-effort inverse for shapes the adapter did not
 * install (a shared perspective may already carry SDNA); fields with no
 * spec equivalent are dropped rather than invented (see GAPS.md).
 */

import {
  type Tree, type TreeValue, t, child, children, get, refusal,
  SD, FIELD_TYPES, symbolName,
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

// ---- MODEL tree -> ShapeJson ----

/**
 * Translate a MODEL definition tree into the `ShapeJson`
 * `perspective.registerShapes` stores. Returns the tree itself on
 * `null` — impossible here since validation happens in `modelDefToEntry`.
 */
export function modelToShape(def: Tree, namespace = 'spec://'): ShapeJson {
  const name = get(def, SD.NAME) as string;
  const properties: PropertyShapeJson[] = [];

  for (const p of children(def, SD.PROPERTY)) {
    const n = get(p, SD.NAME) as string;
    const ty = get(p, SD.TYPE) as string;
    const path = `${namespace}${n}`;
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
    const m = get(r, SD.MODEL) as string;
    const many = child(r, SD.MANY) !== undefined;
    const path = `${namespace}${n}`;
    const prop: PropertyShapeJson = {
      name: n,
      path,
      node_kind: 'IRI',
      relation_kind: many ? 'hasMany' : 'hasOne',
      collection: many || undefined,
      target_class_name: m,
      class: `${namespace}${m}Shape`,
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
  }

  const shape: ShapeJson = {
    node_shape_uri: `${namespace}${name}Shape`,
    target_class: `${namespace}${name}`,
    properties,
    constructor_actions: [],
    destructor_actions: [],
  };
  const hint = get(def, SD.INTERPRETATION_HINT);
  if (typeof hint === 'string') shape.interpretation_hint = hint;
  return shape;
}

// ---- ShapeJson -> MODEL tree ----

/**
 * Reconstruct a MODEL definition tree from a registered `ShapeJson`
 * (for DESCRIBE of shapes this adapter did not install). Fields a spec
 * MODEL cannot say (flags, options, getters, ordering, transforms…) are
 * dropped — see GAPS.md.
 */
export function shapeToModel(shape: ShapeJson): Tree {
  const kids: Tree[] = [t(SD.NAME, localName(shape.target_class))];
  for (const p of shape.properties ?? []) {
    if (p.name === undefined) continue;
    if (p.relation_kind !== undefined || (p.node_kind === 'IRI' && (p.class !== undefined || p.target_class_name !== undefined))) {
      const kids2: Tree[] = [t(SD.NAME, p.name)];
      const model = p.target_class_name
        ?? (p.class !== undefined ? localName(p.class).replace(/Shape$/, '') : undefined);
      kids2.push(t(SD.MODEL, model ?? ''));
      if (p.collection === true || p.relation_kind === 'hasMany' || p.relation_kind === 'belongsToMany') {
        kids2.push(t(SD.MANY));
      }
      kids.push(t(SD.RELATION, undefined, ...kids2));
    } else {
      const kids2: Tree[] = [t(SD.NAME, p.name)];
      kids2.push(t(SD.TYPE, p.node_kind === 'IRI' ? 'address' : (DATATYPE_TYPE[p.datatype ?? ''] ?? p.datatype ?? 'string')));
      if ((p.min_count ?? 0) >= 1) kids2.push(t(SD.REQUIRED));
      if (typeof p.resolve_language === 'string') kids2.push(t(SD.RESOLVE_VIA, p.resolve_language));
      kids.push(t(SD.PROPERTY, undefined, ...kids2));
    }
  }
  if (typeof shape.interpretation_hint === 'string') {
    kids.push(t(SD.INTERPRETATION_HINT, shape.interpretation_hint));
  }
  return t(SD.MODEL, undefined, ...kids);
}

// ---- the catalog ----

export interface FieldMeta {
  symbol: string;
  name: string;
  kind: 'property' | 'relation';
  type?: string;
  required: boolean;
  many: boolean;
  /** Relation target model name, when declared. */
  target?: string;
}

export interface ModelEntry {
  name: string;
  symbol: string;
  fields: Map<string, FieldMeta>;
  required: Set<string>;
  /** The original MODEL def, when this adapter installed it. */
  def?: Tree;
}

/**
 * The models the adapter knows: installed through it, or discovered via
 * `perspective.shapes()`. Keyed by record-root symbol (`TASK`).
 */
export class ModelCatalog {
  readonly models = new Map<string, ModelEntry>();

  /** Validate a MODEL definition tree and register it.
   *  Returns a REFUSAL tree (symbol REFUSAL) on bad input. */
  addDef(def: Tree): Tree | undefined {
    const name = get(def, SD.NAME);
    if (typeof name === 'string' && this.models.has(symbolName(name))) {
      return refusal('invalid', 'CREATE/MODEL', `model '${name}' already installed`);
    }
    const entry = entryFromDef(def);
    if (entry.symbol === 'REFUSAL') return entry;
    this.models.set((entry as ModelEntry).symbol, entry as ModelEntry);
    return undefined;
  }

  /** Register a discovered shape (`perspective.shapes` answer). */
  addShape(shape: ShapeJson): void {
    const name = localName(shape.target_class);
    const symbol = symbolName(name);
    if (this.models.has(symbol)) return;
    const fields = new Map<string, FieldMeta>();
    const required = new Set<string>();
    for (const p of shape.properties ?? []) {
      if (p.name === undefined) continue;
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
        target: p.target_class_name,
      });
      if (req) required.add(sym);
    }
    this.models.set(symbol, { name, symbol, fields, required });
  }

  get(symbol: string): ModelEntry | undefined {
    return this.models.get(symbol);
  }

  /** Field meta for a symbol on a model. */
  field(model: ModelEntry, symbol: string): FieldMeta | undefined {
    return model.fields.get(symbol);
  }

  /** All symbols for DESCRIBE's SYMBOL_TABLE (install order). */
  symbols(): string[] {
    return [...this.models.values()].flatMap(m => [m.symbol, ...m.fields.keys()]);
  }
}

/** Validate a MODEL definition tree without touching a catalog.
 *  Returns the entry, or a REFUSAL tree (symbol 'REFUSAL'). */
export function entryFromDef(def: Tree): ModelEntry | Tree {
  const name = get(def, SD.NAME);
  if (typeof name !== 'string') {
    return refusal('invalid', 'MODEL/NAME', 'MODEL definition needs a NAME');
  }
  const symbol = symbolName(name);
  const fields = new Map<string, FieldMeta>();
  const required = new Set<string>();
  for (const c of def.children ?? []) {
    if (c.symbol === SD.NAME || c.symbol === SD.INTERPRETATION_HINT) continue;
    if (c.symbol === SD.PROPERTY) {
      const n = get(c, SD.NAME);
      const ty = get(c, SD.TYPE);
      if (typeof n !== 'string' || typeof ty !== 'string') {
        return refusal('invalid', 'MODEL/PROPERTY', 'PROPERTY needs NAME and TYPE');
      }
      if (!FIELD_TYPES.includes(ty)) {
        return refusal('invalid', 'MODEL/PROPERTY/TYPE', `unknown type '${ty}'`);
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
      const m = get(c, SD.MODEL);
      if (typeof n !== 'string' || typeof m !== 'string') {
        return refusal('invalid', 'MODEL/RELATION', 'RELATION needs NAME and MODEL');
      }
      const sym = symbolName(n);
      fields.set(sym, {
        symbol: sym, name: n, kind: 'relation', type: 'address', required: false,
        many: child(c, SD.MANY) !== undefined, target: m,
      });
      continue;
    }
    return refusal('invalid', `MODEL/${c.symbol}`, 'unknown MODEL child');
  }
  return { name, symbol, fields, required, def };
}
