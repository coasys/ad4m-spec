/**
 * Social DNA — builders and readers for MODEL definition trees
 * (spec section 4). FLOW and VIEW are types only in this step —
 * no behaviour.
 *
 * Symbol names derived from a model are upper-cased: model "Task" ->
 * record root symbol TASK, property "title" -> field symbol TITLE.
 */

import { type Tree, t, child, children, get } from './tree.js';

export const SD = {
  SOCIAL_DNA: 'SOCIAL_DNA', SYMBOL_TABLE: 'SYMBOL_TABLE',
  MODEL: 'MODEL', FLOW: 'FLOW', VIEW: 'VIEW',
  NAME: 'NAME', PROPERTY: 'PROPERTY', TYPE: 'TYPE', REQUIRED: 'REQUIRED',
  RESOLVE_VIA: 'RESOLVE_VIA', RELATION: 'RELATION', MANY: 'MANY',
  INTERPRETATION_HINT: 'INTERPRETATION_HINT',
} as const;

export type FieldType = 'string' | 'integer' | 'float' | 'boolean' | 'address';

export const FIELD_TYPES: readonly string[] = ['string', 'integer', 'float', 'boolean', 'address'];

/** Symbol a model or field name maps to (spec: upper-cased). */
export function symbolName(name: string): string {
  return name.toUpperCase();
}

// ---- Builders ----

export function property(
  name: string,
  type: FieldType,
  opts?: { required?: boolean; resolveVia?: string },
): Tree {
  const kids = [t(SD.NAME, name), t(SD.TYPE, type)];
  if (opts?.required) kids.push(t(SD.REQUIRED));
  if (opts?.resolveVia !== undefined) kids.push(t(SD.RESOLVE_VIA, opts.resolveVia));
  return t(SD.PROPERTY, undefined, ...kids);
}

export function relation(name: string, model: string, opts?: { many?: boolean }): Tree {
  const kids = [t(SD.NAME, name), t(SD.MODEL, model)];
  if (opts?.many) kids.push(t(SD.MANY));
  return t(SD.RELATION, undefined, ...kids);
}

export function model(
  name: string,
  def: { properties?: Tree[]; relations?: Tree[]; hint?: string },
): Tree {
  const kids = [t(SD.NAME, name)];
  kids.push(...(def.properties ?? []), ...(def.relations ?? []));
  if (def.hint !== undefined) kids.push(t(SD.INTERPRETATION_HINT, def.hint));
  return t(SD.MODEL, undefined, ...kids);
}

// ---- Readers ----

export function modelName(def: Tree): string | undefined {
  return get(def, SD.NAME) as string | undefined;
}

export function modelHint(def: Tree): string | undefined {
  return get(def, SD.INTERPRETATION_HINT) as string | undefined;
}

export interface PropertyDef {
  name: string;
  type: string;
  required: boolean;
  resolveVia?: string;
  node: Tree;
}

export interface RelationDef {
  name: string;
  model: string;
  many: boolean;
  node: Tree;
}

export function propertiesOf(def: Tree): PropertyDef[] {
  return children(def, SD.PROPERTY).map(p => ({
    name: get(p, SD.NAME) as string,
    type: get(p, SD.TYPE) as string,
    required: child(p, SD.REQUIRED) !== undefined,
    resolveVia: get(p, SD.RESOLVE_VIA) as string | undefined,
    node: p,
  }));
}

export function relationsOf(def: Tree): RelationDef[] {
  return children(def, SD.RELATION).map(r => ({
    name: get(r, SD.NAME) as string,
    model: get(r, SD.MODEL) as string,
    many: child(r, SD.MANY) !== undefined,
    node: r,
  }));
}

/** Field symbols this model declares (properties + relations, upper-cased). */
export function fieldSymbols(def: Tree): string[] {
  return [
    ...propertiesOf(def).map(p => symbolName(p.name)),
    ...relationsOf(def).map(r => symbolName(r.name)),
  ];
}

/** Symbols of properties marked REQUIRED (upper-cased). */
export function requiredFields(def: Tree): string[] {
  return propertiesOf(def).filter(p => p.required).map(p => symbolName(p.name));
}

// ---- FLOW / VIEW: types only (no behaviour in this step) ----

export type FlowTree = Tree;
export type ViewTree = Tree;
