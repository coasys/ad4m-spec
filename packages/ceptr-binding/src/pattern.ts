/**
 * Patterns: the string in a PATTERN node is a Semtrex with provenance
 * clauses (spec section 3), written in the spec's loose surface notation.
 *
 * This module:
 *   - scans for spec features this scope does NOT run (`~`, `<`, `>` value
 *     tests and `#` count captures) so callers can refuse them honestly,
 *   - normalizes the spec's loose notation into strict ceptr-js semtrex
 *     (`/TASK(...)` -> `/TASK/(...)`; `*<c:COMMENT>` -> `(<c:COMMENT>|.)*`),
 *   - registers capture names as symbols and runs the match, returning
 *     captures as core Trees (with provenance).
 */

import {
  type SemNode, type SemTable, type ProvenanceContext, type MatchResult,
  parseSemtrex, matchr, getMatchedNodes,
} from 'ceptr-js';
import { type Tree, type TreeValue } from '@ad4m-spec/core';
import { ensureSymbol } from './semtable.js';
import { fromSem } from './convert.js';

// ---- Value tests: `FIELD~"s"`, `FIELD<v`, `FIELD<=v`, `FIELD>v`, `FIELD>=v` ----

export interface ValueTest {
  /** Upper-cased field symbol the test applies to. */
  field: string;
  op: '~' | '<' | '<=' | '>' | '>=';
  value: TreeValue;
}

/**
 * Split the spec's value tests out of a pattern string.
 *
 * ceptr-js has no value-test operators, so a `TITLE~"spec"` or
 * `PRIORITY<5` element cannot reach the semtrex parser. This pulls every
 * element of that form out of the pattern's TOP-LEVEL children group
 * (the `(...)` that descends from the root label) and returns the tests
 * for the caller to evaluate itself; the stripped elements are replaced
 * with `.*` so the remaining pattern still parses.
 *
 * Tests inside nested groups (`COMMENTS/(BODY~"x")`), captures or
 * provenance clauses stay in the text — `scanUnsupported` then still
 * reports them `not-supported`, which is honest: a nested test means
 * "the linked instance's field", a different question than a field test
 * on the instance itself.
 */
export function splitValueTests(pattern: string): { pattern: string; tests: ValueTest[] } {
  const tests: ValueTest[] = [];
  const items = topLevelItems(pattern);
  if (items === null) return { pattern, tests };
  let out = '';
  let cursor = 0;
  for (const it of items) {
    const test = parseValueTest(pattern.slice(it.start, it.end));
    if (test === undefined) continue;
    tests.push(test);
    out += pattern.slice(cursor, it.start) + '.*';
    cursor = it.end;
  }
  if (tests.length === 0) return { pattern, tests };
  out += pattern.slice(cursor);
  return { pattern: out, tests };
}

interface Span { start: number; end: number }

/** Spans of the comma-separated items inside the pattern's first
 *  top-level `(...)` group, or null when there is none. Depth is tracked
 *  over `()`, `<>`, `{}` (and string/char literals) so commas and tests
 *  nested at any deeper level are not seen. */
function topLevelItems(pattern: string): Span[] | null {
  let par = 0, ang = 0, bra = 0;
  let inStr = false, inChar = false, esc = false;
  let itemStart = -1;
  const items: Span[] = [];
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (inStr || inChar) {
      const quote = inStr ? '"' : "'";
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === quote) { inStr = false; inChar = false; }
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === "'") { inChar = true; continue; }
    if (c === '{') { bra++; continue; }
    if (c === '}') { bra = Math.max(0, bra - 1); continue; }
    if (bra > 0) continue;
    // `<` opens an angle group only for a capture name `<n:...>`/`<n>`;
    // `X<5` is a value test and must not swallow the comma after it.
    if (c === '<' && (ang > 0 || (par > 0 && /[A-Za-z_][A-Za-z0-9_-]*[:>]/.test(pattern.slice(i + 1))))) {
      ang++;
      continue;
    }
    if (c === '>' && ang > 0) { ang--; continue; }
    if (c === '(') {
      par++;
      if (par === 1 && ang === 0) itemStart = i + 1;
      continue;
    }
    if (c === ')') {
      if (par === 1 && ang === 0 && itemStart >= 0) {
        if (pattern.slice(itemStart, i).trim() !== '') items.push({ start: itemStart, end: i });
      }
      par = Math.max(0, par - 1);
      continue;
    }
    if (c === ',' && par === 1 && ang === 0 && itemStart >= 0) {
      if (pattern.slice(itemStart, i).trim() !== '') items.push({ start: itemStart, end: i });
      itemStart = i + 1;
    }
  }
  return items.length === 0 ? null : items;
}

const VALUE_TEST_RE =
  /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(<=|>=|~|<|>)\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?\d+(?:\.\d+)?|true|false|null)\s*$/;

function parseValueTest(text: string): ValueTest | undefined {
  const m = VALUE_TEST_RE.exec(text);
  if (m === null) return undefined;
  const lit = m[3];
  let value: TreeValue;
  if (lit.startsWith('"') || lit.startsWith("'")) {
    value = lit.startsWith('"')
      ? JSON.parse(lit) as string
      : lit.slice(1, -1).replace(/\\(.)/g, '$1');
  } else if (lit === 'true' || lit === 'false') {
    value = lit === 'true';
  } else if (lit === 'null') {
    value = null;
  } else {
    value = parseFloat(lit);
  }
  return { field: m[1].toUpperCase(), op: m[2] as ValueTest['op'], value };
}

/** Evaluate a value test against one field statement's value:
 *  `~` is a case-insensitive substring test (strings); `<` `<=` `>` `>=`
 *  compare numbers numerically and strings lexicographically — every
 *  other type pairing does not match. */
export function valueTest(v: TreeValue | undefined, test: ValueTest): boolean {
  if (v === undefined || v === null) return false;
  if (test.op === '~') {
    return typeof v === 'string' && typeof test.value === 'string'
      && v.toLowerCase().includes(test.value.toLowerCase());
  }
  const c = compareValues(v, test.value);
  if (c === undefined) return false;
  switch (test.op) {
    case '<': return c < 0;
    case '<=': return c <= 0;
    case '>': return c > 0;
    case '>=': return c >= 0;
  }
}

function compareValues(a: TreeValue, b: TreeValue): number | undefined {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  return undefined;
}

// ---- Unsupported-feature scan ----

/**
 * Scan a pattern string for features the spec defines but this scope
 * does not run. Returns a short feature tag ('#', '~', '<', '>') or null.
 *
 * Skips string/char literals and the inside of braces `{}` (provenance
 * clauses legitimately contain `<`/`>`: `by:<W>`, `at<"T">`, `level>=x`).
 */
export function scanUnsupported(pattern: string): string | null {
  let braceDepth = 0;
  let inStr = false, inChar = false, esc = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (inChar) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === "'") inChar = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === "'") { inChar = true; continue; }
    if (c === '{') { braceDepth++; continue; }
    if (c === '}') { braceDepth = Math.max(0, braceDepth - 1); continue; }
    if (braceDepth > 0) continue;

    if (c === '#') return '#';
    if (c === '~' && startsValue(pattern, i + 1)) return '~';
    if ((c === '<' || c === '>') && startsValue(pattern, i + 1, true)) return c;
  }
  return null;
}

/** Does the input, after optional whitespace (and an optional `=` for
 *  range checks), start a literal value — quote, char, digit or minus? */
function startsValue(s: string, from: number, allowEq = false): boolean {
  let j = from;
  while (j < s.length && /\s/.test(s[j])) j++;
  if (allowEq && s[j] === '=') {
    j++;
    while (j < s.length && /\s/.test(s[j])) j++;
  }
  const d = s[j];
  return d !== undefined && (d === '"' || d === "'" || d === '-' || (d >= '0' && d <= '9'));
}

// ---- Spec-notation normalization ----

/**
 * Loose spec notation -> strict ceptr-js semtrex.
 *
 *   /TASK( X )            -> /TASK/( X )        ("(" after a label = descend)
 *   *<c: COMMENT>         -> (<c:COMMENT>|.)*   ("capture all comments")
 *
 * The second rewrite gives the spec's intended "scan the children and
 * collect every COMMENT under c": `(<c:COMMENT>|.)*` captures each COMMENT
 * child as one `c` result. (Repetition *inside* a capture drops it —
 * a ceptr-js limitation — so the alternation idiom is used instead.)
 */
export function normalizePattern(pattern: string): string {
  return expandLabelParens(expandStarCaptures(pattern));
}

function expandStarCaptures(p: string): string {
  let out = '';
  let inStr = false, inChar = false, esc = false;
  let i = 0;
  while (i < p.length) {
    const c = p[i];
    if (inStr || inChar) {
      out += c;
      const quote = inStr ? '"' : "'";
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === quote) { inStr = false; inChar = false; }
      i++;
      continue;
    }
    if (c === '"') { inStr = true; out += c; i++; continue; }
    if (c === "'") { inChar = true; out += c; i++; continue; }
    if (c === '*') {
      let j = i + 1;
      while (j < p.length && /\s/.test(p[j])) j++;
      if (p[j] === '<') {
        const end = matchingAngle(p, j);
        if (end !== -1) {
          out += `(${p.slice(j, end + 1)}|.)*`;
          i = end + 1;
          continue;
        }
      }
    }
    out += c;
    i++;
  }
  return out;
}

/** Index of the `>` closing the `<` at `from`, or -1. Strings skipped. */
function matchingAngle(s: string, from: number): number {
  let depth = 0;
  let inStr = false, inChar = false, esc = false;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (inStr || inChar) {
      const quote = inStr ? '"' : "'";
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === quote) { inStr = false; inChar = false; }
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === "'") { inChar = true; continue; }
    if (c === '<') depth++;
    if (c === '>') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function expandLabelParens(p: string): string {
  let out = '';
  let inStr = false, inChar = false, esc = false;
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (inStr || inChar) {
      out += c;
      const quote = inStr ? '"' : "'";
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === quote) { inStr = false; inChar = false; }
      continue;
    }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === "'") { inChar = true; out += c; continue; }
    if (c === '(') {
      // `(` directly following an identifier char means "children of that symbol"
      let j = i - 1;
      while (j >= 0 && /\s/.test(p[j])) j--;
      if (j >= 0 && /[A-Za-z0-9_]/.test(p[j])) {
        out += '/(';
        continue;
      }
    }
    out += c;
  }
  return out;
}

// ---- Capture names ----

/** Capture names used in a pattern: `<name:...>` and `by:<name>`. */
export function captureNames(pattern: string): string[] {
  const norm = normalizePattern(pattern);
  const names = new Set<string>();
  for (const m of norm.matchAll(/<\s*([A-Za-z_][A-Za-z0-9_]*)\s*:/g)) names.add(m[1]);
  for (const m of norm.matchAll(/by\s*:\s*<\s*([A-Za-z_][A-Za-z0-9_]*)\s*>/g)) names.add(m[1]);
  return [...names];
}

// ---- Parse + match ----

/** Normalize, register capture names, parse. Throws SemtrexParseError. */
export function parsePattern(sem: SemTable, pattern: string): SemNode {
  const norm = normalizePattern(pattern);
  for (const name of captureNames(norm)) ensureSymbol(sem, name);
  return parseSemtrex(sem, norm);
}

export interface MatchCapture {
  /** Capture name as written in the pattern (case preserved). */
  name: string;
  /** Set for `by:<name>` author captures — the captured agent id. */
  author?: string;
  /** The matched subtrees, converted back to core Trees (with provenance). */
  nodes: Tree[];
}

/**
 * Run a parsed pattern against one instance tree.
 * Returns null on no match, else the captures in pattern order.
 * Same-named captures merge into one entry (their node lists concatenate);
 * `by:<name>` author captures stay one entry per occurrence.
 */
export function matchTree(
  sem: SemTable,
  stx: SemNode,
  target: SemNode,
  ctx?: ProvenanceContext,
): MatchCapture[] | null {
  const results = matchr(stx, target, ctx);
  if (results === null) return null;

  const flat: MatchResult[] = [];
  const visit = (rs: MatchResult[]): void => {
    for (const r of rs) {
      flat.push(r);
      visit(r.children);
    }
  };
  visit(results);

  const out: MatchCapture[] = [];
  const treeCaps = new Map<string, MatchCapture>();
  for (const r of flat) {
    const name = sem.getSymbolLabel(r.symbol)
      ?? `${r.symbol.context}:${r.symbol.semtype}:${r.symbol.id}`;
    if (r.author !== undefined) {
      out.push({ name, author: r.author, nodes: [] });
      continue;
    }
    const nodes = getMatchedNodes(target, r).map(n => fromSem(n, sem));
    const existing = treeCaps.get(name);
    if (existing) existing.nodes.push(...nodes);
    else {
      const cap: MatchCapture = { name, nodes };
      treeCaps.set(name, cap);
      out.push(cap);
    }
  }
  return out;
}
