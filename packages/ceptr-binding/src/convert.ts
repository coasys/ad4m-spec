/**
 * Tree <-> SemNode conversion, provenance included.
 *
 * Symbols map by name through the SemTable (unknown names are registered
 * on the fly so conversion is total). Surfaces map directly for
 * string/number/boolean/null; SemanticID surfaces come back as their
 * label, Uint8Array surfaces as base64 strings.
 */

import {
  type SemNode, type SemTable, type SemanticID, type Surface,
  newNode, setProvenance, newProvenance, findChild, semeq, SYMBOLS,
} from 'ceptr-js';
import { type Tree, type Provenance, type TreeValue } from '@ad4m-spec/core';
import { ensureSymbol } from './semtable.js';

export function toSem(tree: Tree, sem: SemTable): SemNode {
  const sym = ensureSymbol(sem, tree.symbol);
  const node = newNode(null, sym, toSurface(tree.value));
  for (const c of tree.children ?? []) {
    const cs = toSem(c, sem);
    cs.parent = node;
    node.children.push(cs);
  }
  if (tree.provenance) setProvenance(node, provToSem(tree.provenance));
  return node;
}

export function fromSem(node: SemNode, sem: SemTable): Tree {
  const tree: Tree = {
    symbol: sem.getSymbolLabel(node.symbol)
      ?? `${node.symbol.context}:${node.symbol.semtype}:${node.symbol.id}`,
  };
  if (node.surface !== null) tree.value = fromSurface(node.surface, sem);
  if (node.children.length > 0) tree.children = node.children.map(c => fromSem(c, sem));
  const p = node.provenance ? provFromSem(node.provenance) : undefined;
  if (p) tree.provenance = p;
  return tree;
}

function toSurface(v: TreeValue | undefined): Surface {
  return v === undefined ? null : v;
}

function fromSurface(s: Surface, sem: SemTable): TreeValue {
  if (s === null) return null;
  if (typeof s === 'string' || typeof s === 'number' || typeof s === 'boolean') return s;
  if (s instanceof Uint8Array) return Buffer.from(s).toString('base64');
  const sid = s as SemanticID;
  return sem.getSymbolLabel(sid) ?? `${sid.context}:${sid.semtype}:${sid.id}`;
}

// ---- Provenance ----
// (PROVENANCE (AUTHOR:a) (TIME:t) [(VIA:v)] [(PROOF (PROOF_KEY:k) (PROOF_SIGNATURE:s) [(PROOF_ANCHOR:an)])])
// PROVENANCE/AUTHOR/TIME/... are fixed base SemanticIDs in ceptr-js, so
// they compare by identity — no table lookup needed.

function provToSem(p: Provenance): SemNode {
  return newProvenance({
    author: p.author,
    time: p.time,
    via: p.via,
    proof: p.proof && { key: p.proof.key, signature: p.proof.signature, anchor: p.proof.anchor },
  });
}

function fieldStr(node: SemNode, sym: SemanticID): string | undefined {
  const c = findChild(node, sym);
  return c && typeof c.surface === 'string' ? c.surface : undefined;
}

function provFromSem(prov: SemNode): Provenance | undefined {
  const author = fieldStr(prov, SYMBOLS.AUTHOR);
  const time = fieldStr(prov, SYMBOLS.TIME);
  if (author === undefined || time === undefined) return undefined;
  const out: Provenance = { author, time };
  const via = fieldStr(prov, SYMBOLS.VIA);
  if (via !== undefined) out.via = via;
  const proof = prov.children.find(c => semeq(c.symbol, SYMBOLS.PROOF));
  if (proof) {
    const key = fieldStr(proof, SYMBOLS.PROOF_KEY);
    const signature = fieldStr(proof, SYMBOLS.PROOF_SIGNATURE);
    if (key !== undefined && signature !== undefined) {
      out.proof = { key, signature };
      const anchor = fieldStr(proof, SYMBOLS.PROOF_ANCHOR);
      if (anchor !== undefined) out.proof.anchor = anchor;
    }
  }
  return out;
}
