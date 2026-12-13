/**
 * Social DNA — builders and readers for SHAPE definition trees
 * (spec section 4). FLOW and VIEW are types only in this step —
 * no behaviour.
 *
 * Symbol names derived from a shape are upper-cased: shape "Task" ->
 * instance root symbol TASK, property "title" -> field symbol TITLE.
 */

import { type Tree, t, child, children, get, cloneTree } from './tree.js';

export const SD = {
  SOCIAL_DNA: 'SOCIAL_DNA', SYMBOL_TABLE: 'SYMBOL_TABLE',
  SHAPE: 'SHAPE', FLOW: 'FLOW', VIEW: 'VIEW',
  NAME: 'NAME', PROPERTY: 'PROPERTY', TYPE: 'TYPE', REQUIRED: 'REQUIRED',
  RESOLVE_VIA: 'RESOLVE_VIA', RELATION: 'RELATION', MANY: 'MANY',
  /** `ORDERED` on a MANY RELATION: its members read back in the order they
   *  were written (spec 5.1), not in statement-time order. */
  ORDERED: 'ORDERED',
  INTERPRETATION_HINT: 'INTERPRETATION_HINT',
  READ: 'READ', WRITABLE_BY: 'WRITABLE_BY',
  /** Optional IRI bindings (spec 5.1): `CLASS <iri>` on a SHAPE binds the
   *  instance's class IRI; `PREDICATE <iri>` on a PROPERTY or RELATION
   *  binds the statement predicate. Absent, a scope mints them itself. */
  CLASS: 'CLASS', PREDICATE: 'PREDICATE',
  // flow definition vocabulary (spec: AD4M's own names in upper case)
  INPUT_TYPES: 'INPUT_TYPES', STATE: 'STATE', TRANSITION: 'TRANSITION',
  ACTION_NAME: 'ACTION_NAME', FROM_STATE: 'FROM_STATE', TO_STATE: 'TO_STATE',
  ACTIONS: 'ACTIONS', ACTION: 'ACTION', REQUIRES: 'REQUIRES',
  CONSENSUS_RULE: 'CONSENSUS_RULE', N: 'N', FROM_ROLE: 'FROM_ROLE',
  // run vocabulary (the derived /RUN tree)
  RUN: 'RUN', PROPOSAL: 'PROPOSAL', PROPOSER: 'PROPOSER',
  ACCEPTED_BY: 'ACCEPTED_BY', RATIONALE: 'RATIONALE', OUTPUTS: 'OUTPUTS',
  OPEN_TRANSITION: 'OPEN_TRANSITION', MAY_PROPOSE: 'MAY_PROPOSE',
  MAY_ACCEPT: 'MAY_ACCEPT',
} as const;

export type FieldType = 'string' | 'integer' | 'float' | 'boolean' | 'address';

export const FIELD_TYPES: readonly string[] = ['string', 'integer', 'float', 'boolean', 'address'];

/** Reading rules a PROPERTY may declare (spec section 8.17). The draft
 *  defines their semantics; the reference scope stores and describes
 *  them but does not apply them. */
export type ReadRule = 'latest' | 'creator' | 'mine' | 'all' | 'agreement';

export const READ_RULES: readonly string[] = ['latest', 'creator', 'mine', 'all', 'agreement'];

/** The `READ` child of a PROPERTY: `READ <rule>` plus, for `agreement`,
 *  `N` and `FROM_ROLE` (a pattern, as on CONSENSUS_RULE). */
export interface ReadRuleDef {
  rule: string;
  n?: number;
  fromRole?: string;
}

/** Symbol a shape or field name maps to (spec: upper-cased). */
export function symbolName(name: string): string {
  return name.toUpperCase();
}

// ---- Builders ----

export function property(
  name: string,
  type: FieldType,
  opts?: {
    required?: boolean;
    resolveVia?: string;
    read?: ReadRule | ReadRuleDef;
    writableBy?: string;
    predicate?: string;
  },
): Tree {
  const kids = [t(SD.NAME, name), t(SD.TYPE, type)];
  if (opts?.required) kids.push(t(SD.REQUIRED));
  if (opts?.resolveVia !== undefined) kids.push(t(SD.RESOLVE_VIA, opts.resolveVia));
  if (opts?.predicate !== undefined) kids.push(t(SD.PREDICATE, opts.predicate));
  if (opts?.read !== undefined) {
    const r = opts.read;
    const rule: ReadRuleDef = typeof r === 'string' ? { rule: r } : r;
    const rk: Tree[] = [];
    if (rule.n !== undefined) rk.push(t(SD.N, rule.n));
    if (rule.fromRole !== undefined) rk.push(t(SD.FROM_ROLE, rule.fromRole));
    kids.push(t(SD.READ, rule.rule, ...rk));
  }
  if (opts?.writableBy !== undefined) kids.push(t(SD.WRITABLE_BY, opts.writableBy));
  return t(SD.PROPERTY, undefined, ...kids);
}

/** A RELATION with no `SHAPE` child is untyped — its members may be
 *  instances of any shape (spec 5.1: SHAPE names the member's shape
 *  *when declared*). */
export function relation(
  name: string,
  shape?: string,
  opts?: { many?: boolean; ordered?: boolean; predicate?: string },
): Tree {
  const kids = [t(SD.NAME, name)];
  if (shape !== undefined) kids.push(t(SD.SHAPE, shape));
  if (opts?.many) kids.push(t(SD.MANY));
  if (opts?.ordered) kids.push(t(SD.ORDERED));
  if (opts?.predicate !== undefined) kids.push(t(SD.PREDICATE, opts.predicate));
  return t(SD.RELATION, undefined, ...kids);
}

export function shape(
  name: string,
  def: { properties?: Tree[]; relations?: Tree[]; hint?: string; classIri?: string },
): Tree {
  const kids = [t(SD.NAME, name)];
  if (def.classIri !== undefined) kids.push(t(SD.CLASS, def.classIri));
  kids.push(...(def.properties ?? []), ...(def.relations ?? []));
  if (def.hint !== undefined) kids.push(t(SD.INTERPRETATION_HINT, def.hint));
  return t(SD.SHAPE, undefined, ...kids);
}

// ---- Readers ----

export function shapeName(def: Tree): string | undefined {
  return get(def, SD.NAME) as string | undefined;
}

export function shapeHint(def: Tree): string | undefined {
  return get(def, SD.INTERPRETATION_HINT) as string | undefined;
}

/** The bound class IRI (`CLASS` child), when the def carries one. */
export function classIriOf(def: Tree): string | undefined {
  return get(def, SD.CLASS) as string | undefined;
}

export interface PropertyDef {
  name: string;
  type: string;
  required: boolean;
  resolveVia?: string;
  /** The bound statement predicate (`PREDICATE` child), when declared. */
  predicate?: string;
  /** The declared reading rule, when the PROPERTY carries a READ child. */
  read?: ReadRuleDef;
  /** The declared provenance clause (`{by:…}`), verbatim. */
  writableBy?: string;
  node: Tree;
}

export interface RelationDef {
  name: string;
  /** The member shape's name — absent on an untyped relation. */
  shape?: string;
  many: boolean;
  /** `ORDERED`: members read back in written order. */
  ordered: boolean;
  /** The bound statement predicate (`PREDICATE` child), when declared. */
  predicate?: string;
  node: Tree;
}

export function propertiesOf(def: Tree): PropertyDef[] {
  return children(def, SD.PROPERTY).map(p => {
    const readNode = child(p, SD.READ);
    const read: ReadRuleDef | undefined = readNode === undefined ? undefined : {
      rule: readNode.value as string,
      ...(get(readNode, SD.N) !== undefined ? { n: get(readNode, SD.N) as number } : {}),
      ...(get(readNode, SD.FROM_ROLE) !== undefined
        ? { fromRole: get(readNode, SD.FROM_ROLE) as string } : {}),
    };
    return {
      name: get(p, SD.NAME) as string,
      type: get(p, SD.TYPE) as string,
      required: child(p, SD.REQUIRED) !== undefined,
      resolveVia: get(p, SD.RESOLVE_VIA) as string | undefined,
      ...(get(p, SD.PREDICATE) !== undefined
        ? { predicate: get(p, SD.PREDICATE) as string } : {}),
      ...(read !== undefined ? { read } : {}),
      ...(get(p, SD.WRITABLE_BY) !== undefined
        ? { writableBy: get(p, SD.WRITABLE_BY) as string } : {}),
      node: p,
    };
  });
}

export function relationsOf(def: Tree): RelationDef[] {
  return children(def, SD.RELATION).map(r => ({
    name: get(r, SD.NAME) as string,
    ...(get(r, SD.SHAPE) !== undefined ? { shape: get(r, SD.SHAPE) as string } : {}),
    many: child(r, SD.MANY) !== undefined,
    ordered: child(r, SD.ORDERED) !== undefined,
    ...(get(r, SD.PREDICATE) !== undefined
      ? { predicate: get(r, SD.PREDICATE) as string } : {}),
    node: r,
  }));
}

/** Field symbols this shape declares (properties + relations, upper-cased). */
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

// ---- FLOW ----

export type FlowTree = Tree;
export type ViewTree = Tree;

export interface FlowStateDef {
  name: string;
  value: number;
  /** Guard: a pattern string; the state can be entered only when it
   *  matches the run's instance. */
  requires?: string;
  /** How many DISTINCT authors (proposer + accepters) the move needs,
   *  and which role pattern they must be members of, if any. */
  consensus?: { n: number; fromRole?: string };
}

export interface FlowTransitionDef {
  actionName: string;
  fromState: string;
  toState: string;
  /** `ACTION` trees, each wrapping one EMIT op — the draft leaves the
   *  form open; the chosen spelling is `ACTIONS ( *ACTION(<op>) )` and
   *  bare `*ACTION(<op>)` children read the same way. */
  actions?: Tree[];
}

export interface FlowDef {
  name: string;
  inputTypes: string[];
  states: FlowStateDef[];
  transitions: FlowTransitionDef[];
}

export interface FlowDefError {
  what: string;
  message: string;
}

/**
 * Read a `FLOW` definition tree. Structural reading only — a scope
 * turns the error into its REFUSAL. `INPUT_TYPES` children are read
 * by value (any symbol); `REQUIRES` / `FROM_ROLE` carry pattern
 * strings as their values.
 */
export function readFlowDef(tree: Tree): { def: FlowDef } | { error: FlowDefError } {
  const err = (what: string, message: string): { error: FlowDefError } => ({ error: { what, message } });
  const name = get(tree, SD.NAME);
  if (typeof name !== 'string') return err('FLOW/NAME', 'FLOW definition needs a NAME');

  const inputTypes: string[] = [];
  for (const it of children(tree, SD.INPUT_TYPES)) {
    if (typeof it.value === 'string') inputTypes.push(it.value);
    for (const c of it.children ?? []) {
      if (typeof c.value === 'string') inputTypes.push(c.value);
    }
  }

  const states: FlowStateDef[] = [];
  for (const s of children(tree, SD.STATE)) {
    const sn = get(s, SD.NAME);
    const v = get(s, 'VALUE');
    if (typeof sn !== 'string') return err('FLOW/STATE/NAME', 'STATE needs a NAME');
    if (typeof v !== 'number') return err('FLOW/STATE/VALUE', `STATE '${sn}' needs a number VALUE`);
    const st: FlowStateDef = { name: sn, value: v };
    const req = child(s, SD.REQUIRES);
    if (req !== undefined) {
      if (typeof req.value !== 'string') {
        return err('FLOW/STATE/REQUIRES', `REQUIRES on '${sn}' needs a pattern value`);
      }
      st.requires = req.value;
    }
    const cons = child(s, SD.CONSENSUS_RULE);
    if (cons !== undefined) {
      const n = get(cons, SD.N);
      if (typeof n !== 'number' || n < 1) {
        return err('FLOW/STATE/CONSENSUS_RULE', `CONSENSUS_RULE on '${sn}' needs N >= 1`);
      }
      const role = child(cons, SD.FROM_ROLE);
      if (role !== undefined && typeof role.value !== 'string') {
        return err('FLOW/STATE/CONSENSUS_RULE', `FROM_ROLE on '${sn}' needs a pattern value`);
      }
      st.consensus = { n, ...(role !== undefined ? { fromRole: role.value as string } : {}) };
    }
    states.push(st);
  }

  const transitions: FlowTransitionDef[] = [];
  for (const tr of children(tree, SD.TRANSITION)) {
    const action = get(tr, SD.ACTION_NAME);
    const from = get(tr, SD.FROM_STATE);
    const to = get(tr, SD.TO_STATE);
    if (typeof action !== 'string' || typeof from !== 'string' || typeof to !== 'string') {
      return err('FLOW/TRANSITION', 'TRANSITION needs ACTION_NAME, FROM_STATE and TO_STATE');
    }
    for (const a of children(tr, SD.ACTIONS)) {
      if ((a.children ?? []).some(c => c.symbol !== SD.ACTION)) {
        return err('FLOW/TRANSITION/ACTIONS', 'an ACTIONS child must be an ACTION tree');
      }
    }
    const actions: Tree[] = [
      ...children(tr, SD.ACTION),
      ...children(tr, SD.ACTIONS).flatMap(a => children(a, SD.ACTION)),
    ];
    transitions.push({
      actionName: action, fromState: from, toState: to,
      ...(actions.length > 0 ? { actions: actions.map(cloneTree) } : {}),
    });
  }
  return { def: { name, inputTypes, states, transitions } };
}

/** The single EMIT op an `ACTION` wraps (`ACTION ( <op> )`), or
 *  undefined when the ACTION holds anything else. */
export function actionOpOf(action: Tree): Tree | undefined {
  const kids = action.children ?? [];
  return kids.length === 1 ? kids[0] : undefined;
}

/** The state a run starts in: the lowest VALUE, name-asc on ties
 *  (AD4M sorts states ascending by value). */
export function initialFlowState(def: FlowDef): string | undefined {
  if (def.states.length === 0) return undefined;
  const sorted = [...def.states].sort((a, b) => a.value - b.value || (a.name < b.name ? -1 : 1));
  return sorted[0].name;
}

export function flowStateOf(def: FlowDef, name: string): FlowStateDef | undefined {
  return def.states.find(s => s.name === name);
}

/** The transition that lets `from` reach `to`, if the flow declares one. */
export function flowTransition(def: FlowDef, from: string, to: string): FlowTransitionDef | undefined {
  return def.transitions.find(tr => tr.fromState === from && tr.toState === to);
}
