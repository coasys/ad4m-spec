/**
 * Structural matcher for TreePatterns (see spec/vectors/README.md).
 *
 * A pattern node is `'*'` (any subtree) or an object with optional keys:
 *   symbol      literal | '*'
 *   value       literal | '*' (any value incl. none) | '$var'
 *   children    '*' (don't check) | array — exact length + order, where a
 *               trailing '...' element allows unmatched trailing children
 *   provenance  '*' (must be present) | object with scalar fields
 *               (author/time/via/proof.key/proof.signature/proof.anchor),
 *               each literal | '*' | '$var'
 *
 * '$var' in an expect-position binds on first use, compares afterwards.
 * In send trees '$var' must already be bound (substitution).
 */

import { type Tree, type Provenance } from '@ad4m-spec/core';

export type TreePattern = '*' | PatternObject;

export interface PatternObject {
  symbol?: string;
  value?: unknown;
  children?: '*' | (TreePattern | '...')[];
  provenance?: '*' | ProvenancePattern;
}

export interface ProvenancePattern {
  author?: unknown;
  time?: unknown;
  via?: unknown;
  proof?: { key?: unknown; signature?: unknown; anchor?: unknown } | '*';
}

export interface MatchOutcome {
  ok: boolean;
  error?: string;
  /** Variables bound while matching a node whose symbol is HANDLE. */
  handles: { name: string; value: string }[];
}

export function matchPattern(
  actual: Tree,
  pattern: TreePattern,
  bindings: Map<string, unknown>,
): MatchOutcome {
  const handles: { name: string; value: string }[] = [];
  const error = matchNode(actual, pattern, bindings, '$', handles);
  return { ok: error === undefined, error, handles };
}

function matchNode(
  actual: Tree,
  pattern: TreePattern,
  bindings: Map<string, unknown>,
  path: string,
  handles: { name: string; value: string }[],
): string | undefined {
  if (pattern === '*') return undefined;
  const p = pattern as PatternObject;

  if (p.symbol !== undefined && p.symbol !== '*' && p.symbol !== actual.symbol) {
    return `${path}: symbol '${actual.symbol}' != '${p.symbol}'`;
  }
  if (p.value !== undefined) {
    const e = matchScalar(actual.value, p.value, bindings, `${path}.value`, actual.symbol, handles);
    if (e) return e;
  }
  if (p.provenance !== undefined) {
    const e = matchProvenance(actual.provenance, p.provenance, bindings, `${path}.provenance`, handles);
    if (e) return e;
  }
  if (p.children !== undefined && p.children !== '*') {
    const kids = actual.children ?? [];
    const pats = p.children;
    const rest = pats.length > 0 && pats[pats.length - 1] === '...';
    const want = rest ? pats.slice(0, -1) : pats;
    if (!rest && kids.length !== want.length) {
      return `${path}.children: ${kids.length} children, expected ${want.length}`;
    }
    if (kids.length < want.length) {
      return `${path}.children: ${kids.length} children, expected at least ${want.length}`;
    }
    for (let i = 0; i < want.length; i++) {
      const e = matchNode(kids[i], want[i] as TreePattern, bindings, `${path}.children[${i}]`, handles);
      if (e) return e;
    }
  }
  return undefined;
}

function matchScalar(
  actual: unknown,
  expected: unknown,
  bindings: Map<string, unknown>,
  path: string,
  symbol: string,
  handles: { name: string; value: string }[],
): string | undefined {
  if (expected === '*') {
    if (actual === undefined) return `${path}: expected some value, got none`;
    return undefined;
  }
  if (typeof expected === 'string' && expected.startsWith('$')) {
    const name = expected.slice(1);
    if (bindings.has(name)) {
      if (bindings.get(name) !== actual) {
        return `${path}: $${name} bound to ${JSON.stringify(bindings.get(name))}, got ${JSON.stringify(actual)}`;
      }
    } else {
      bindings.set(name, actual);
      if (symbol === 'HANDLE' && typeof actual === 'string') {
        handles.push({ name, value: actual });
      }
    }
    return undefined;
  }
  if (actual !== expected) {
    return `${path}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`;
  }
  return undefined;
}

function matchProvenance(
  actual: Provenance | undefined,
  pattern: '*' | ProvenancePattern,
  bindings: Map<string, unknown>,
  path: string,
  handles: { name: string; value: string }[],
): string | undefined {
  if (pattern === '*') {
    return actual === undefined ? `${path}: expected provenance, got none` : undefined;
  }
  if (actual === undefined) return `${path}: expected provenance, got none`;
  for (const key of ['author', 'time', 'via'] as const) {
    const exp = pattern[key];
    if (exp === undefined) continue;
    const e = matchScalar(actual[key], exp, bindings, `${path}.${key}`, '', handles);
    if (e) return e;
  }
  if (pattern.proof !== undefined) {
    if (pattern.proof === '*') {
      if (actual.proof === undefined) return `${path}.proof: expected a proof`;
    } else {
      const pa = actual.proof;
      if (pa === undefined) return `${path}.proof: expected a proof`;
      for (const key of ['key', 'signature', 'anchor'] as const) {
        const exp = pattern.proof[key];
        if (exp === undefined) continue;
        const e = matchScalar(pa[key], exp, bindings, `${path}.proof.${key}`, '', handles);
        if (e) return e;
      }
    }
  }
  return undefined;
}

/**
 * Deep-substitute `$var` string values in a send-tree. Variables must be
 * bound already. Returns a fresh tree.
 */
export function substitute(node: unknown, bindings: Map<string, unknown>, path = '$'): unknown {
  if (node === null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(x => substitute(x, bindings, path));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (typeof v === 'string' && v.startsWith('$') && v.length > 1 && /^[A-Za-z0-9_]+$/.test(v.slice(1))) {
      const name = v.slice(1);
      if (!bindings.has(name)) {
        throw new Error(`${path}.${k}: unbound variable '$${name}'`);
      }
      out[k] = bindings.get(name);
    } else {
      out[k] = substitute(v, bindings, `${path}.${k}`);
    }
  }
  return out;
}
