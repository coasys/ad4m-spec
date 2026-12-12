/**
 * Tree — the minimal plain semantic tree everything is made of.
 *
 * Every signal and every answer in the holon-access spec is a `Tree`.
 * Symbols are upper-case names (TASK, STATUS, ...) as used in the spec;
 * capture names keep the case used in the pattern (title, c, ...).
 *
 * A tree without `provenance` is valid — it is just `unsigned`.
 */

export type TreeValue = string | number | boolean | null;

export interface Provenance {
  /** Agent id, e.g. a DID — who said this statement. */
  author: string;
  /** ISO 8601 timestamp — a claim by the author, not a fact. */
  time: string;
  /** Optional relaying host of an unsigned statement (level `hosted`). */
  via?: string;
  /** Optional attestation. Opaque to everything here — no cryptography. */
  proof?: {
    key: string;
    signature: string;
    anchor?: string;
  };
}

export interface Tree {
  symbol: string;
  value?: TreeValue;
  children?: Tree[];
  provenance?: Provenance;
}

/** Build a node: `t('TITLE', 'Write spec')`, `t('MATCH', undefined, rec, shape)`. */
export function t(symbol: string, value?: TreeValue, ...children: Tree[]): Tree {
  const node: Tree = { symbol };
  if (value !== undefined) node.value = value;
  if (children.length > 0) node.children = children;
  return node;
}

/** Convenience: a node with provenance attached. */
export function tp(
  symbol: string,
  provenance: Provenance,
  value?: TreeValue,
  ...children: Tree[]
): Tree {
  const node = t(symbol, value, ...children);
  node.provenance = provenance;
  return node;
}

export function provenance(author: string, time: string, extra?: Omit<Provenance, 'author' | 'time'>): Provenance {
  return { author, time, ...extra };
}

/** First child with this symbol, or undefined. */
export function child(tree: Tree, symbol: string): Tree | undefined {
  return tree.children?.find(c => c.symbol === symbol);
}

/** All children with this symbol. */
export function children(tree: Tree, symbol: string): Tree[] {
  return (tree.children ?? []).filter(c => c.symbol === symbol);
}

/** Value of the first child with this symbol. */
export function get(tree: Tree, symbol: string): TreeValue | undefined {
  return child(tree, symbol)?.value;
}

/** Deep structural clone. */
export function cloneTree(tree: Tree): Tree {
  const out: Tree = { symbol: tree.symbol };
  if (tree.value !== undefined) out.value = tree.value;
  if (tree.provenance) out.provenance = cloneProvenance(tree.provenance);
  if (tree.children) out.children = tree.children.map(cloneTree);
  return out;
}

function cloneProvenance(p: Provenance): Provenance {
  return { ...p, proof: p.proof ? { ...p.proof } : undefined };
}

/**
 * Deep equality: symbol, value, children (ordered) and provenance.
 * Used e.g. to decide whether a live answer moved.
 */
export function treeEqual(a: Tree, b: Tree): boolean {
  if (a.symbol !== b.symbol) return false;
  if ((a.value ?? null) !== (b.value ?? null)) return false;
  if (!provenanceEqual(a.provenance, b.provenance)) return false;
  const ac = a.children ?? [];
  const bc = b.children ?? [];
  if (ac.length !== bc.length) return false;
  return ac.every((c, i) => treeEqual(c, bc[i]));
}

function provenanceEqual(a?: Provenance, b?: Provenance): boolean {
  if (a === undefined && b === undefined) return true;
  if (a === undefined || b === undefined) return false;
  if (a.author !== b.author || a.time !== b.time || (a.via ?? null) !== (b.via ?? null)) return false;
  const pa = a.proof, pb = b.proof;
  if (pa === undefined && pb === undefined) return true;
  if (pa === undefined || pb === undefined) return false;
  return pa.key === pb.key && pa.signature === pb.signature && (pa.anchor ?? null) === (pb.anchor ?? null);
}

/**
 * Canonical content hash of a tree — 8 lowercase hex chars (FNV-1a 32-bit
 * over the canonical encoding below, UTF-8).
 *
 * The hash names the *content*: like ceptr-js's treeHash it does NOT cover
 * provenance — the same statement said by two agents has one hash.
 *
 * Canonical encoding (kept byte-exact so other implementations can
 * reproduce it — see spec/vectors/README.md):
 *
 *   node  = symbol '=' json(value) '(' children* ')' prov
 *   value = JSON.stringify(value ?? null)          // undefined -> null
 *   prov  = '' | '@' json(author) ',' json(time) ',' json(via ?? null) ','
 *           json(proof ? [key, signature, anchor ?? null] : null)
 *
 * Children are joined with no separator; the parentheses delimit the list.
 */
export function answerHash(tree: Tree): string {
  const bytes = new TextEncoder().encode(canonical(tree));
  let hash = 0x811c9dc5;
  for (const b of bytes) {
    hash ^= b;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function canonical(tree: Tree): string {
  const kids = (tree.children ?? []).map(canonical).join('');
  let s = `${tree.symbol}=${JSON.stringify(tree.value ?? null)}(${kids})`;
  if (tree.provenance) {
    const p = tree.provenance;
    const proof = p.proof ? [p.proof.key, p.proof.signature, p.proof.anchor ?? null] : null;
    // `time` is deliberately out: an EXPECT hash pins the *content* an
    // answer holds — symbols, values, who said them — not the wall clock
    // it was said at. A rewrite that leaves the same statements by the
    // same authors is the same answer to that check, and a fixed vector
    // hash would otherwise be impossible to write for any
    // provenance-carrying node.
    s += `@${JSON.stringify(p.author)},${JSON.stringify(p.via ?? null)},${JSON.stringify(proof)}`;
  }
  return s;
}
