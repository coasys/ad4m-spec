/**
 * patternToAst — a parsed semtrex (the SemNode that `parsePattern` returns)
 * as a plain data tree, for translators that must not import ceptr-js.
 *
 * The AST mirrors the semtrex tree node-for-node: nothing is evaluated,
 * flattened or dropped — every unsupported node arrives as a kind the
 * consumer can refuse honestly.
 */

import {
  type SemNode, type SemTable, type SemanticID, semeq, SYMBOLS,
} from 'ceptr-js';
import { type TreeValue } from '@ad4m-spec/core';

// ---- AST ----

export type PatternAst =
  | { kind: 'descend'; of: PatternAst }
  /** `LABEL`, `{LABEL,...}` or `!LABEL` — `of` is the `/` child when present. */
  | { kind: 'symbol'; symbols: string[]; negated: boolean; prov: ProvTest[]; of?: PatternAst }
  | { kind: 'any'; prov: ProvTest[] }
  /** `FIELD=v`, `FIELD!={...}` etc. — `values` is a list already (set or single). */
  | { kind: 'value'; field: string; negated: boolean; values: TreeValue[]; prov: ProvTest[] }
  | { kind: 'sequence'; items: PatternAst[] }
  | { kind: 'or'; branches: PatternAst[] }
  | { kind: 'not'; of: PatternAst }
  /** `<name:inner>` — a named capture around an inner pattern. */
  | { kind: 'group'; capture: string; of: PatternAst }
  | { kind: 'repeat'; op: '*' | '+' | '?'; of: PatternAst }
  | { kind: 'walk'; of: PatternAst }
  /** A semtrex node this listing does not name — the symbol label, for WHAT. */
  | { kind: 'other'; symbol: string };

export type ProvTest =
  | { kind: 'by'; by: { type: 'self' } | { type: 'did'; did: string } | { type: 'role'; role: string } | { type: 'capture'; name: string } }
  | { kind: 'levelMin'; level: string }
  | { kind: 'timeCmp'; op: string; time: string };

// ---- conversion ----

const label = (sem: SemTable, sid: SemanticID): string =>
  sem.getSymbolLabel(sid) ?? `${sid.context}:${sid.semtype}:${sid.id}`;

function provTests(sem: SemTable, prov: SemNode): ProvTest[] {
  const out: ProvTest[] = [];
  for (const c of prov.children) {
    const s = c.symbol;
    if (semeq(s, SYMBOLS.SEMTREX_BY_LITERAL)) {
      out.push({ kind: 'by', by: { type: 'did', did: String(c.surface) } });
    } else if (semeq(s, SYMBOLS.SEMTREX_BY_SELF)) {
      out.push({ kind: 'by', by: { type: 'self' } });
    } else if (semeq(s, SYMBOLS.SEMTREX_BY_ROLE)) {
      out.push({ kind: 'by', by: { type: 'role', role: String(c.surface) } });
    } else if (semeq(s, SYMBOLS.SEMTREX_BY_CAPTURE)) {
      out.push({ kind: 'by', by: { type: 'capture', name: label(sem, c.surface as SemanticID) } });
    } else if (semeq(s, SYMBOLS.SEMTREX_LEVEL_MIN)) {
      out.push({ kind: 'levelMin', level: String(c.surface) });
    } else if (semeq(s, SYMBOLS.SEMTREX_TIME_CMP)) {
      const timeNode = c.children.find(n => semeq(n.symbol, SYMBOLS.TIME));
      out.push({ kind: 'timeCmp', op: String(c.surface), time: String(timeNode?.surface ?? '') });
    }
  }
  return out;
}

function takeProv(sem: SemTable, node: SemNode): { prov: ProvTest[]; rest: SemNode[] } {
  const prov: ProvTest[] = [];
  const rest: SemNode[] = [];
  for (const c of node.children) {
    if (semeq(c.symbol, SYMBOLS.SEMTREX_PROVENANCE)) prov.push(...provTests(sem, c));
    else rest.push(c);
  }
  return { prov, rest };
}

/** Convert a SemNode produced by `parsePattern` (strict ceptr-js semtrex)
 *  into a plain PatternAst. */
export function patternToAst(sem: SemTable, node: SemNode): PatternAst {
  const s = node.symbol;

  if (semeq(s, SYMBOLS.SEMTREX_DESCEND)) {
    return { kind: 'descend', of: patternToAst(sem, node.children[0]) };
  }

  if (semeq(s, SYMBOLS.SEMTREX_SYMBOL_LITERAL) || semeq(s, SYMBOLS.SEMTREX_SYMBOL_LITERAL_NOT)) {
    const { prov, rest } = takeProv(sem, node);
    const symbols: string[] = [];
    let of: PatternAst | undefined;
    for (const c of rest) {
      if (semeq(c.symbol, SYMBOLS.SEMTREX_SYMBOL)) {
        symbols.push(label(sem, c.surface as SemanticID));
      } else if (semeq(c.symbol, SYMBOLS.SEMTREX_SYMBOL_SET)) {
        for (const m of c.children) symbols.push(label(sem, m.surface as SemanticID));
      } else {
        of = patternToAst(sem, c); // `/` child element
      }
    }
    return {
      kind: 'symbol', symbols,
      negated: semeq(s, SYMBOLS.SEMTREX_SYMBOL_LITERAL_NOT),
      prov, ...(of !== undefined ? { of } : {}),
    };
  }

  if (semeq(s, SYMBOLS.SEMTREX_SYMBOL_ANY)) {
    const { prov } = takeProv(sem, node);
    return { kind: 'any', prov };
  }

  if (semeq(s, SYMBOLS.SEMTREX_VALUE_LITERAL) || semeq(s, SYMBOLS.SEMTREX_VALUE_LITERAL_NOT)) {
    const { prov, rest } = takeProv(sem, node);
    // Value nodes carry the field's SemanticID as their symbol and the value
    // as their surface; a SEMTREX_VALUE_SET groups several of them.
    const valueNodes = rest.length === 1 && semeq(rest[0].symbol, SYMBOLS.SEMTREX_VALUE_SET)
      ? rest[0].children
      : rest;
    return {
      kind: 'value',
      field: label(sem, valueNodes[0]?.symbol ?? ({} as SemanticID)),
      negated: semeq(s, SYMBOLS.SEMTREX_VALUE_LITERAL_NOT),
      values: valueNodes.map(v => v.surface as TreeValue),
      prov,
    };
  }

  if (semeq(s, SYMBOLS.SEMTREX_SEQUENCE)) {
    return { kind: 'sequence', items: node.children.map(c => patternToAst(sem, c)) };
  }
  if (semeq(s, SYMBOLS.SEMTREX_OR)) {
    return { kind: 'or', branches: node.children.map(c => patternToAst(sem, c)) };
  }
  if (semeq(s, SYMBOLS.SEMTREX_NOT)) {
    return { kind: 'not', of: patternToAst(sem, node.children[0]) };
  }
  if (semeq(s, SYMBOLS.SEMTREX_GROUP)) {
    return {
      kind: 'group',
      capture: label(sem, node.surface as SemanticID),
      of: patternToAst(sem, node.children[0]),
    };
  }
  if (semeq(s, SYMBOLS.SEMTREX_ZERO_OR_MORE)) {
    return { kind: 'repeat', op: '*', of: patternToAst(sem, node.children[0]) };
  }
  if (semeq(s, SYMBOLS.SEMTREX_ONE_OR_MORE)) {
    return { kind: 'repeat', op: '+', of: patternToAst(sem, node.children[0]) };
  }
  if (semeq(s, SYMBOLS.SEMTREX_ZERO_OR_ONE)) {
    return { kind: 'repeat', op: '?', of: patternToAst(sem, node.children[0]) };
  }
  if (semeq(s, SYMBOLS.SEMTREX_WALK)) {
    return { kind: 'walk', of: patternToAst(sem, node.children[0]) };
  }

  const name = sem.getSymbolLabel(s) ?? `${s.context}:${s.semtype}:${s.id}`;
  return { kind: 'other', symbol: name };
}
