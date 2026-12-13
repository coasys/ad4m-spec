/**
 * Signals and answers — the five signal trees and their answer trees,
 * exactly as in spec section 5.
 *
 * Builders produce plain Trees; readers destructure answer Trees.
 * A pattern is carried as a string in a PATTERN node.
 */

import { type Provenance, type Tree, type TreeValue, t, child, children, get } from './tree.js';

// ---- Symbols used by the signals (upper-case, per spec) ----

export const S = {
  // signals
  ASK: 'ASK', EMIT: 'EMIT', DESCRIBE: 'DESCRIBE', SIGNAL: 'SIGNAL', RESOLVE: 'RESOLVE',
  CANCEL: 'CANCEL',
  // signal parts
  SCOPE: 'SCOPE', PATTERN: 'PATTERN', ENVELOPE: 'ENVELOPE', LIVE: 'LIVE',
  ORDER: 'ORDER', KEY: 'KEY', DIRECTION: 'DIRECTION', LIMIT: 'LIMIT', OFFSET: 'OFFSET',
  COUNT: 'COUNT', FOR: 'FOR',
  BATCH: 'BATCH', EXPECT: 'EXPECT', HASH: 'HASH',
  CREATE: 'CREATE', UPDATE: 'UPDATE', DELETE: 'DELETE', SET: 'SET', ADD: 'ADD', REMOVE: 'REMOVE',
  // SIGNAL + RESOLVE + home-scope parts
  TAG: 'TAG', TO: 'TO', PAYLOAD: 'PAYLOAD', GET: 'GET', PUT: 'PUT', VALUE: 'VALUE',
  ADDRESS: 'ADDRESS', LOCAL: 'LOCAL', SHARED: 'SHARED', MEMBER: 'MEMBER', LANGUAGE: 'LANGUAGE',
  // answers
  MATCHES: 'MATCHES', MATCH: 'MATCH', INSTANCE: 'INSTANCE', SHAPE: 'SHAPE',
  HANDLE: 'HANDLE', TOTAL: 'TOTAL', RECEIPT: 'RECEIPT', ID: 'ID',
  REFUSAL: 'REFUSAL', KIND: 'KIND', WHAT: 'WHAT', MESSAGE: 'MESSAGE',
  DESCRIPTION: 'DESCRIPTION', SOCIAL_DNA: 'SOCIAL_DNA', CAPABILITIES: 'CAPABILITIES',
  SYMBOL_TABLE: 'SYMBOL_TABLE', SYMBOL: 'SYMBOL',
} as const;

export type RefusalKind =
  'not-supported' | 'not-allowed' | 'invalid'
  | 'not-found' | 'already-exists' | 'unavailable' | 'timeout';

// ---- Envelope ----

export interface OrderSpec {
  /** A capture name, or `created` / `updated` (instance rule, spec section 4).
   *  Inside a FOR clip, `created` / `updated` order the capture's
   *  statement children by their provenance time. */
  key: string;
  direction?: 'ascending' | 'descending';
}

/** Per-capture envelope: order/limit/offset applied to one captured
 *  relation's children — `FOR c (ORDER…, LIMIT n)` in the wire form. */
export interface ForSpec {
  /** The capture name the clip applies to (FOR's value). */
  capture: string;
  order?: OrderSpec;
  limit?: number;
  offset?: number;
}

export interface EnvelopeSpec {
  order?: OrderSpec | OrderSpec[];
  limit?: number;
  offset?: number;
  /** Also return the total as TOTAL in the answer. */
  count?: boolean;
  for?: ForSpec[];
}

export function envelope(spec: EnvelopeSpec): Tree {
  const kids: Tree[] = [];
  const orders = spec.order === undefined ? []
    : Array.isArray(spec.order) ? spec.order : [spec.order];
  for (const o of orders) {
    kids.push(t(S.ORDER, undefined,
      t(S.KEY, o.key),
      t(S.DIRECTION, o.direction ?? 'ascending')));
  }
  if (spec.limit !== undefined) kids.push(t(S.LIMIT, spec.limit));
  if (spec.offset !== undefined) kids.push(t(S.OFFSET, spec.offset));
  if (spec.count) kids.push(t(S.COUNT));
  for (const f of spec.for ?? []) {
    const fkids: Tree[] = [];
    if (f.order !== undefined) {
      fkids.push(t(S.ORDER, undefined,
        t(S.KEY, f.order.key),
        t(S.DIRECTION, f.order.direction ?? 'ascending')));
    }
    if (f.limit !== undefined) fkids.push(t(S.LIMIT, f.limit));
    if (f.offset !== undefined) fkids.push(t(S.OFFSET, f.offset));
    kids.push(t(S.FOR, f.capture, ...fkids));
  }
  return t(S.ENVELOPE, undefined, ...kids);
}

// ---- Signal builders ----

export function ask(opts: {
  scope?: string;
  pattern: string;
  envelope?: EnvelopeSpec | Tree;
  live?: boolean;
}): Tree {
  const kids: Tree[] = [];
  if (opts.scope !== undefined) kids.push(t(S.SCOPE, opts.scope));
  kids.push(t(S.PATTERN, opts.pattern));
  if (opts.envelope) {
    kids.push(typeof (opts.envelope as Tree).symbol === 'string'
      ? opts.envelope as Tree
      : envelope(opts.envelope as EnvelopeSpec));
  }
  if (opts.live) kids.push(t(S.LIVE));
  return t(S.ASK, undefined, ...kids);
}

export function cancel(handle: string): Tree {
  return t(S.CANCEL, undefined, t(S.HANDLE, handle));
}

export function describe(scope?: string): Tree {
  return t(S.DESCRIBE, undefined, ...(scope === undefined ? [] : [t(S.SCOPE, scope)]));
}

export interface ExpectSpec {
  /** Re-run this pattern and compare the answer hash… */
  pattern?: string;
  /** …or compare the hash of the last answer sent for this live handle. */
  handle?: string;
  hash: string;
}

export function expect(spec: ExpectSpec): Tree {
  const kids: Tree[] = [];
  if (spec.pattern !== undefined) kids.push(t(S.PATTERN, spec.pattern));
  if (spec.handle !== undefined) kids.push(t(S.HANDLE, spec.handle));
  kids.push(t(S.HASH, spec.hash));
  return t(S.EXPECT, undefined, ...kids);
}

/**
 * CREATE of an instance (`create({shape: 'Task', fields: {...}})`)
 * or of a definition (`create({shape: shapeDefTree})` — installing social
 * DNA is an EMIT, spec section 5).
 */
export function create(opts: {
  shape: string | Tree;
  id?: string;
  fields?: Record<string, TreeValue> | Tree[];
}): Tree {
  const kids: Tree[] = [];
  if (typeof opts.shape === 'string') kids.push(t(S.SHAPE, opts.shape));
  else kids.push(opts.shape);
  if (opts.id !== undefined) kids.push(t(S.ID, opts.id));
  if (opts.fields) {
    if (Array.isArray(opts.fields)) kids.push(...opts.fields);
    else for (const [k, v] of Object.entries(opts.fields)) kids.push(t(k, v));
  }
  return t(S.CREATE, undefined, ...kids);
}

export interface Field {
  symbol: string;
  value?: TreeValue;
  children?: Tree[];
}

function field(f: Field): Tree {
  return t(f.symbol, f.value, ...(f.children ?? []));
}

export function update(addr: string, ops: { set?: Field[]; add?: Field[]; remove?: Field[] }): Tree {
  const kids: Tree[] = [t(S.INSTANCE, addr)];
  if (ops.set) kids.push(t(S.SET, undefined, ...ops.set.map(field)));
  if (ops.add) kids.push(t(S.ADD, undefined, ...ops.add.map(field)));
  if (ops.remove) kids.push(t(S.REMOVE, undefined, ...ops.remove.map(field)));
  return t(S.UPDATE, undefined, ...kids);
}

export function del(addr: string): Tree {
  return t(S.DELETE, undefined, t(S.INSTANCE, addr));
}

/**
 * EMIT wrapping ops in a BATCH (all-or-nothing, spec section 5).
 * Ops are CREATE/UPDATE/DELETE trees; pass `expect` to pin an earlier answer.
 */
export function emitBatch(opts: {
  scope?: string;
  ops: Tree[];
  expect?: ExpectSpec;
}): Tree {
  const kids: Tree[] = [];
  if (opts.scope !== undefined) kids.push(t(S.SCOPE, opts.scope));
  const batchKids: Tree[] = [];
  if (opts.expect) batchKids.push(expect(opts.expect));
  batchKids.push(...opts.ops);
  kids.push(t(S.BATCH, undefined, ...batchKids));
  return t(S.EMIT, undefined, ...kids);
}

/** EMIT without a BATCH wrapper — a single op is a one-op batch. */
export function emit(opts: { scope?: string; ops: Tree[] }): Tree {
  const kids: Tree[] = [];
  if (opts.scope !== undefined) kids.push(t(S.SCOPE, opts.scope));
  kids.push(...opts.ops);
  return t(S.EMIT, undefined, ...kids);
}

// ---- Answer builders (also used by scope implementations) ----

export function refusal(kind: RefusalKind, what: string, message?: string): Tree {
  const kids = [t(S.KIND, kind), t(S.WHAT, what)];
  if (message !== undefined) kids.push(t(S.MESSAGE, message));
  return t(S.REFUSAL, undefined, ...kids);
}

export function receipt(...ids: (string | Tree)[]): Tree {
  return t(S.RECEIPT, undefined,
    ...ids.map(id => typeof id === 'string' ? t(S.ID, id) : id));
}

export function matches(kids: Tree[]): Tree {
  return t(S.MATCHES, undefined, ...kids);
}

export function matchNode(
  instanceAddr: string,
  shapeName: string,
  captures: Tree[],
  provenance?: Provenance,
): Tree {
  const inst = t(S.INSTANCE, instanceAddr);
  // The INSTANCE child carries the instance root's provenance — the author
  // and time of the create that made it (spec 5.1: the root holds the
  // create's provenance, and a match is how the root is read).
  if (provenance !== undefined) inst.provenance = { ...provenance };
  return t(S.MATCH, undefined, inst, t(S.SHAPE, shapeName), ...captures);
}

// ---- Answer readers ----

export function isRefusal(tree: Tree): boolean {
  return tree.symbol === S.REFUSAL;
}

export function refusalKind(tree: Tree): RefusalKind | undefined {
  return get(tree, S.KIND) as RefusalKind | undefined;
}

export function refusalWhat(tree: Tree): string | undefined {
  return get(tree, S.WHAT) as string | undefined;
}

export function refusalMessage(tree: Tree): string | undefined {
  return get(tree, S.MESSAGE) as string | undefined;
}

export function isMatches(tree: Tree): boolean {
  return tree.symbol === S.MATCHES;
}

export function matchList(answer: Tree): Tree[] {
  return children(answer, S.MATCH);
}

export function matchAddress(match: Tree): string | undefined {
  return get(match, S.INSTANCE) as string | undefined;
}

export function matchShape(match: Tree): string | undefined {
  return get(match, S.SHAPE) as string | undefined;
}

/** A capture child of a MATCH by capture name (keeps pattern case). */
export function matchCapture(match: Tree, name: string): Tree | undefined {
  return child(match, name);
}

export function capturesOf(match: Tree): Tree[] {
  return (match.children ?? []).filter(c => c.symbol !== S.INSTANCE && c.symbol !== S.SHAPE);
}

export function handleOf(answer: Tree): string | undefined {
  return get(answer, S.HANDLE) as string | undefined;
}

export function totalOf(answer: Tree): number | undefined {
  return get(answer, S.TOTAL) as number | undefined;
}

export function receiptIds(answer: Tree): string[] {
  return children(answer, S.ID).map(c => c.value as string);
}
