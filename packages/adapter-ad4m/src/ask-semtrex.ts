/**
 * ask-semtrex.ts — the ASK surface (spec draft §8.10a): an annotated Semtrex
 * pattern. Nico, 2026-12-15 19:45: Semtrex is the surface, ModelQuery is the
 * compile target. A nested pattern under a relation IS the include; query
 * meta is an annotation on any pattern node, so each level carries its own.
 *
 * This file parses the surface into the QUERY IR of ask.ts, which compiles to
 * ModelQueryInput. Grammar (subset that the probes need):
 *
 *   ask     := '/' SYM ('|' SYM)* annot? ('/'? '(' items ')')?
 *   items   := alt (',' alt)*          children are a SET (FINDINGS A9)
 *   alt     := term ('|' term)*        -> OR
 *   term    := '~' term                -> NOT
 *            | '(' items ')'           -> AND group
 *            | '<' NAME ':' step '>'   -> capture: SELECT / INCLUDE / PROJECT
 *            | step
 *   step    := '#'? '^'? SYM quant? annot? (OP value)? ('/' '(' items ')')?
 *   quant   := '?' (optional: no filter) | '+' (one or more hops) | '*' (zero or more)
 *   annot   := '{' kv (',' kv)* '}'
 *   kv      := order:[+-]key | limit:n | offset:n | after:"c" | count
 *            | level:x | by:"did" | at<"T" | at>"T"
 *   OP      := = != ~ < <= > >=
 *
 * Reading rules:
 *   FIELD op v                -> WHERE test           FIELD (bare) -> EXISTS
 *   REL/(p)                   -> WHERE REL SOME (tests of p); captures in p -> INCLUDE REL
 *   REL?/(p)                  -> INCLUDE only (rows without REL stay)
 *   REL{limit:3,order:-x}/(p) -> the include's own meta
 *   <n:#REL>  <n:#REL+>       -> PROJECT n COUNT (transitive with +)
 *   #REL op v                 -> count filter (refused: no ModelQuery field)
 *   ^REL="id"   ^REL+="id"    -> SCOPE: reached from anchor id over REL (1 hop / walk)
 *   REL="id"                  -> WHERE REL = id (outbound to a known node)
 *   ^REL/(p)  REL+/(p)        -> unanchored reverse / transitive tests: refused
 */

import { type Tree, type TreeValue, t, refusal } from '@ad4m-spec/core';
import { AQ as A } from './ask.js';

type Res<T> = { ok: true; value: T } | { ok: false; refusal: Tree };
const ok = <T>(v: T): Res<T> => ({ ok: true, value: v });
class Refuse extends Error { constructor(public kind: 'invalid' | 'not-supported', public what: string, msg: string) { super(msg); } }

// ---- lexer ----
type Tok = { k: 'sym' | 'str' | 'num' | 'op' | 'p'; v: string };
function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"') {
      let j = i + 1; while (j < src.length && src[j] !== '"') j++;
      out.push({ k: 'str', v: src.slice(i + 1, j) }); i = j + 1; continue;
    }
    const m2 = src.slice(i, i + 2);
    if (['!=', '<=', '>='].includes(m2)) { out.push({ k: 'op', v: m2 }); i += 2; continue; }
    if (/[0-9]/.test(c) || (c === '-' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^-?[0-9]+(\.[0-9]+)?/.exec(src.slice(i))!;
      out.push({ k: 'num', v: m[0] }); i += m[0].length; continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      const v = /^[A-Za-z_$][A-Za-z0-9_.$]*/.exec(src.slice(i))![0];
      out.push({ k: 'sym', v }); i += v.length; continue;
    }
    out.push({ k: '=<>~'.includes(c) ? 'op' : 'p', v: c }); i++;
  }
  return out;
}

// ---- parser ----
interface Annot { [k: string]: TreeValue | true | { op: string; v: TreeValue } }
interface Step {
  kind: 'step'; sym: string; count: boolean; reverse: boolean; quant?: '?' | '+' | '*';
  annot: Annot; op?: string; value?: TreeValue | TreeValue[]; sub?: Item[];
}
type Item =
  | Step
  | { kind: 'cap'; name: string; step: Step }
  | { kind: 'or'; alts: Item[] }
  | { kind: 'not'; item: Item }
  | { kind: 'and'; items: Item[] };

class P {
  i = 0;
  constructor(public toks: Tok[]) {}
  peek(v?: string) { const t = this.toks[this.i]; return v === undefined ? t : (t && t.v === v ? t : undefined); }
  eat(v: string) { if (!this.peek(v)) throw new Refuse('invalid', 'PATTERN', `expected '${v}' at token ${this.i}`); this.i++; }
  sym(): string { const t = this.toks[this.i++]; if (!t || t.k !== 'sym') throw new Refuse('invalid', 'PATTERN', 'expected a symbol'); return t.v; }
  value(): TreeValue | TreeValue[] {
    const t = this.toks[this.i++];
    if (t.k === 'str') return t.v;
    if (t.k === 'num') return Number(t.v);
    if (t.v === '{') { const vs: TreeValue[] = []; while (!this.peek('}')) { vs.push(this.value() as TreeValue); if (this.peek(',')) this.i++; } this.i++; return vs; }
    throw new Refuse('invalid', 'PATTERN', `bad value '${t.v}'`);
  }
  annot(): Annot {
    const a: Annot = {};
    if (!this.peek('{')) return a;
    this.i++;
    while (!this.peek('}')) {
      const k = this.sym();
      if (this.peek(':')) {
        this.i++;
        if (k === 'order') {
          const sign = this.peek('-') || this.peek('+') ? this.toks[this.i++].v : '+';
          a.order = (sign === '-' ? '-' : '+') + this.sym();
        } else { const t = this.toks[this.i++]; a[k] = t.k === 'num' ? Number(t.v) : t.v; }
      } else if (this.peek()?.k === 'op') {
        const op = this.toks[this.i++].v; a[k] = { op, v: this.value() as TreeValue };
      } else a[k] = true;
      if (this.peek(',')) this.i++;
    }
    this.i++;
    return a;
  }
  items(): Item[] { const out = [this.alt()]; while (this.peek(',')) { this.i++; out.push(this.alt()); } return out; }
  alt(): Item { const alts = [this.term()]; while (this.peek('|')) { this.i++; alts.push(this.term()); } return alts.length > 1 ? { kind: 'or', alts } : alts[0]; }
  term(): Item {
    if (this.peek('~')) { this.i++; return { kind: 'not', item: this.term() }; }
    if (this.peek('(')) { this.i++; const items = this.items(); this.eat(')'); return { kind: 'and', items }; }
    if (this.peek('<')) { this.i++; const name = this.sym(); this.eat(':'); const step = this.step(); this.eat('>'); return { kind: 'cap', name, step }; }
    return this.step();
  }
  step(): Step {
    const s: Step = { kind: 'step', sym: '', count: false, reverse: false, annot: {} };
    if (this.peek('#')) { this.i++; s.count = true; }
    if (this.peek('^')) { this.i++; s.reverse = true; }
    s.sym = this.sym();
    for (const q of ['?', '+', '*'] as const) if (this.peek(q)) { this.i++; s.quant = q; }
    s.annot = this.annot();
    const t = this.peek();
    // `>` closes a capture unless a value follows it
    if (t && t.k === 'op' && !(t.v === '>' && !['str', 'num'].includes(this.toks[this.i + 1]?.k ?? '') && this.toks[this.i + 1]?.v !== '{')) {
      this.i++; s.op = t.v; s.value = this.value();
    }
    if (this.peek('/')) { this.i++; this.eat('('); s.sub = this.items(); this.eat(')'); }
    return s;
  }
}

// ---- lowering to the QUERY IR ----
const OPS: Record<string, string> = { '=': A.EQ, '!=': A.NE, '~': A.CONTAINS, '<': A.LT, '<=': A.LTE, '>': A.GT, '>=': A.GTE };
const lowerName = (sym: string) => sym.toLowerCase();

function metaNodes(a: Annot, where: string): Tree[] {
  const out: Tree[] = [];
  for (const [k, v] of Object.entries(a)) {
    if (k === 'order') { const s = String(v); out.push(t(A.ORDER, undefined, t(A.KEY, s.slice(1).toLowerCase()), t(A.DIRECTION, s[0] === '-' ? 'descending' : 'ascending'))); }
    else if (k === 'limit') out.push(t(A.LIMIT, v as number));
    else if (k === 'offset') out.push(t(A.OFFSET, v as number));
    else if (k === 'after') out.push(t(A.AFTER, v === true ? '' : v as string));
    else if (k === 'count') out.push(t(A.COUNT));
    else if (k === 'level') out.push(t(A.LEVEL, v as string));
    else if (k === 'by' || k === 'at') { /* provenance: handled by the caller */ }
    else if (k === 'distinct') throw new Refuse('not-supported', `${where}/{distinct}`, 'distinct: ModelQuery rows are instances, already distinct; on an include the executor de-duplicates targets. No field needed.');
    else throw new Refuse('invalid', `${where}/{${k}}`, 'unknown annotation');
  }
  return out;
}

interface Acc { where: Tree[]; select: string[]; include: Tree[]; project: Tree[]; scope?: Tree }

function opNode(s: Step, where: string): Tree {
  if (s.op === undefined) return t(A.EXISTS);
  const sym = OPS[s.op]; if (!sym) throw new Refuse('invalid', where, `operator ${s.op}`);
  if (Array.isArray(s.value)) {
    if (s.op === '=') return t(A.IN, undefined, ...s.value.map(v => t(A.V, v)));
    if (s.op === '!=') return t(A.NE, s.value as unknown as TreeValue);
  }
  return t(sym, s.value as TreeValue);
}

function provTests(a: Annot, field: string | undefined, where: string): Tree[] {
  const out: Tree[] = [];
  if (typeof a.by === 'string') out.push(field ? t(A.BY, a.by) : t(A.BY, a.by));
  if (a.at && typeof a.at === 'object') {
    const at = a.at as { op: string; v: TreeValue };
    const op = t(OPS[at.op], at.v);
    out.push(field ? t(A.AT, undefined, op) : t(A.CREATED, undefined, op));
  }
  if (field && a.level !== undefined) out.push(t(A.LEVEL, a.level as string));
  return out;
}

function lowerStep(s: Step, acc: Acc, path: string, capture?: string): void {
  const name = lowerName(s.sym);
  const where = `${path}/${s.sym}`;
  if (s.quant === '*') throw new Refuse('not-supported', `${where}*`, 'zero-or-more hops: a Traverse walk excludes its anchor (types.rs L341-346); write the anchor test and REL+ as an OR');
  // reverse edge / walk: needs an anchor value
  if (s.reverse || s.quant === '+') {
    // the walk reports endpoints only: an annotation on the edge cannot ride
    // the hop (`depth` is the one the Traverse takes). Dropping it would
    // violate spec 8.10.1; refuse instead.
    const stray = Object.keys(s.annot).filter(k => s.count && capture ? true : k !== 'depth');
    if (stray.length) throw new Refuse('not-supported', `${where}/{${stray[0]}}`,
      'an annotation on a walk edge: the walk reports endpoints only');
    if (s.count && capture) { acc.project.push(t(A.PROJECT, capture, t(A.FROM, name), t(A.COUNT), ...(s.quant === '+' ? [t(A.TRANSITIVE)] : []))); return; }
    if (s.op !== '=' || typeof s.value !== 'string') {
      throw new Refuse('not-supported', where + (s.reverse ? '/^' : '/+'),
        (s.reverse ? 'a reverse edge' : 'a walk') + ' with no anchor: ModelQuery walks only from named ids (Scope::Traverse, types.rs L311-318). '
        + (s.reverse ? 'Smallest extension: WhereOps some/none over an inverse step (`^rel`), one EXISTS in SPARQL.'
          : 'Smallest extension: a SPARQL property path rel+ inside where.some (no anchor).'));
    }
    if (acc.scope) throw new Refuse('not-supported', where, 'two scopes: ModelQuery has one parent');
    // `^REL="a"`: a --REL--> row (the anchor owns the link; direction out).
    // `REL+="a"` on a row: row --REL+--> a (the row owns it; direction in).
    acc.scope = t(A.SCOPE, undefined, t(A.ANCHOR, s.value), t(A.VIA, name),
      t(A.DIRECTION, s.reverse ? 'out' : 'in'), ...(s.quant === '+' ? [t(A.TRANSITIVE)] : []),
      ...(typeof s.annot.depth === 'number' ? [t(A.MAX_DEPTH, s.annot.depth)] : []));
    if (s.sub) throw new Refuse('not-supported', where, 'a nested pattern on the walk edge: the walk reports endpoints only');
    return;
  }
  if (s.count) {
    if (capture) { acc.project.push(t(A.PROJECT, capture, t(A.FROM, name), t(A.COUNT), ...(s.sub ? [t(A.WHERE, undefined, ...lowerItems(s.sub, `${where}`).where)] : []))); return; }
    acc.where.push(t(A.FIELD, name, t(A.COUNT, undefined, opNode(s, where)))); return;
  }
  const prov = provTests(s.annot, name, where);
  if (s.sub) {
    const inner = lowerItems(s.sub, where);
    if (s.quant !== '?') acc.where.push(t(A.FIELD, name, t(A.SOME, undefined, ...inner.where), ...prov));
    const meta = metaNodes(Object.fromEntries(Object.entries(s.annot).filter(([k]) => k !== 'by' && k !== 'at' && k !== 'level')), where);
    const wantsInclude = capture !== undefined || inner.select.length || inner.include.length || inner.project.length || meta.length;
    if (wantsInclude) {
      acc.include.push(t(A.INCLUDE, name,
        ...(inner.where.length && s.quant === '?' ? [t(A.WHERE, undefined, ...inner.where)] : []),
        ...(inner.select.length ? [t(A.SELECT, undefined, ...inner.select.map(f => t(A.FIELD, f)))] : []),
        ...inner.include, ...inner.project, ...meta));
    }
    return;
  }
  // a capture still matches: <t:TITLE> needs TITLE (as in Semtrex); `?` makes it optional
  if (capture) acc.select.push(name);
  if (s.quant !== '?') acc.where.push(t(A.FIELD, name, opNode(s, where), ...prov));
}

function lowerItems(items: Item[], path: string): Acc {
  const acc: Acc = { where: [], select: [], include: [], project: [] };
  for (const it of items) lowerItem(it, acc, path);
  return acc;
}

function lowerItem(it: Item, acc: Acc, path: string): void {
  switch (it.kind) {
    case 'step': lowerStep(it, acc, path); return;
    case 'cap': lowerStep(it.step, acc, path, it.name); return;
    case 'and': { const a = lowerItems(it.items, path); acc.where.push(...a.where); acc.select.push(...a.select); acc.include.push(...a.include); acc.project.push(...a.project); return; }
    case 'not': {
      const a = lowerItems([it.item], `${path}/~`);
      if (a.select.length || a.include.length) throw new Refuse('invalid', `${path}/~`, 'a capture under ~ captures nothing');
      acc.where.push(t(A.NOT, undefined, ...a.where)); return;
    }
    case 'or': {
      const branches = it.alts.map(b => lowerItems([b], `${path}/|`));
      // captures under | are projections: every branch's fields are selected,
      // and a row carries whichever exist. Which branch matched is not said.
      for (const b of branches) { acc.select.push(...b.select); acc.include.push(...b.include); acc.project.push(...b.project); }
      acc.where.push(t(A.OR, undefined, ...branches.map(b => t(A.AND, undefined, ...b.where)))); return;
    }
  }
}

/** Annotated Semtrex ASK → QUERY IR tree (ask.ts). */
export function semtrexToQuery(pattern: string): Res<Tree> {
  try {
    const p = new P(lex(pattern));
    p.eat('/');
    const shapes = [p.sym()];
    while (p.peek('|')) { p.i++; shapes.push(p.sym()); }
    const annot = p.annot();
    let items: Item[] = [];
    if (p.peek('/')) p.i++;
    if (p.peek('(')) { p.i++; items = p.items(); p.eat(')'); }
    if (p.i < p.toks.length) throw new Refuse('invalid', 'PATTERN', `trailing input at token ${p.i}`);
    const acc = lowerItems(items, 'PATTERN');
    const rootProv = provTests(annot, undefined, 'PATTERN');
    const shapeName = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
    return ok(t(A.QUERY, undefined,
      ...shapes.map(s => t(A.SHAPE, shapeName(s))),
      ...(acc.where.length || rootProv.length ? [t(A.WHERE, undefined, ...acc.where, ...rootProv)] : []),
      ...(acc.scope ? [acc.scope] : []),
      ...(acc.select.length ? [t(A.SELECT, undefined, ...acc.select.map(f => t(A.FIELD, f)))] : []),
      ...acc.include, ...acc.project, ...metaNodes(annot, 'PATTERN')));
  } catch (e) {
    if (e instanceof Refuse) return { ok: false, refusal: refusal(e.kind, e.what, e.message) };
    return { ok: false, refusal: refusal('invalid', 'PATTERN', (e as Error).message) };
  }
}
