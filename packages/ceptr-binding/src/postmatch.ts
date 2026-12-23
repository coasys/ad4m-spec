/**
 * postmatch.ts — the ENVELOPE grammar and the post-match pipeline every
 * evaluator shares: PATTERN is parsed + matched (semtrex + the
 * extracted `~`/`</>` tests), captures folded to nodes, FOR clips
 * applied, ORDER keys compared, OFFSET/LIMIT sliced, COUNT totalled.
 *
 *   Both scopes evaluate with the same rules; what differs per
 *   evaluator is only WHERE the ordered keys come from (`createdAt` /
 *   `updatedAt` / `shapeName` accessors on the record type).
 */

import {
  type Tree, type TreeValue, t, get, refusal, cloneTree, matchNode, S,
} from '@ad4m-spec/core';
import type { SemTable, SemNode, ProvenanceLevel } from 'ceptr-js';
import { toSem } from './convert.js';
import {
  parsePattern, matchTree, splitValueTests, scanUnsupported, captureNames, valueTest,
} from './pattern.js';

export interface OrderClause { key: string; descending: boolean }
export interface ForClip {
  orderKey?: 'created' | 'updated';
  descending: boolean;
  limit?: number;
  offset?: number;
}
export interface ParsedEnvelope {
  orders: OrderClause[];
  limit?: number;
  offset?: number;
  count: boolean;
  forClips: Map<string, ForClip>;
}

/** A record the pipeline can match — an address + its instance tree. */
export interface MatchRecord {
  address: string;
  tree: Tree;
  /** Insertion order — the stable tiebreak after the sort keys. */
  seq: number;
}

export interface MatchCtx {
  self: string;
  hasRole?: (author: string, role: string) => boolean;
  /** Verify-override for the level a matched node reports — spec 8.7's
   *  `verified` only ever comes from a function the caller supplies.
   *  Passed through to ceptr-js's ProvenanceContext. */
  level?: (node: SemNode) => ProvenanceLevel;
}

/** Where ORDER created/updated and the MATCH SHAPE read from. */
export interface RecordAccessors<R extends MatchRecord> {
  createdAt: (r: R) => string | undefined;
  updatedAt: (r: R) => string | undefined;
  shapeName: (r: R) => string;
}

export type AskResult<T> =
  | { ok: true; value: T }
  | { ok: false; refusal: Tree };

const ok = <T>(v: T): AskResult<T> => ({ ok: true, value: v });
const bad = (t_: Tree): AskResult<never> => ({ ok: false, refusal: t_ });

function parseOrderClause(c: Tree, keyErr: (key: string) => string | undefined): OrderClause | Tree {
  const key = get(c, S.KEY);
  if (typeof key !== 'string') {
    return refusal('invalid', 'ENVELOPE/ORDER/KEY', 'ORDER needs a KEY');
  }
  const err = keyErr(key);
  if (err !== undefined) return refusal('invalid', 'ENVELOPE/ORDER/KEY', err);
  const dir = get(c, S.DIRECTION);
  if (dir !== undefined && dir !== 'ascending' && dir !== 'descending') {
    return refusal('invalid', 'ENVELOPE/ORDER/DIRECTION', `bad direction '${dir}'`);
  }
  return { key, descending: dir === 'descending' };
}

/** ORDER/LIMIT/OFFSET/COUNT/FOR — the envelope grammar, or a REFUSAL. */
export function parseEnvelope(env: Tree | undefined, caps: string[]): ParsedEnvelope | Tree {
  const out: ParsedEnvelope = { orders: [], count: false, forClips: new Map() };
  if (env === undefined) return out;
  for (const c of env.children ?? []) {
    switch (c.symbol) {
      case S.ORDER: {
        const clause = parseOrderClause(c, key =>
          key === 'created' || key === 'updated' || caps.includes(key)
            ? undefined : `no such capture or key '${key}'`);
        if ('symbol' in clause) return clause;
        out.orders.push(clause);
        break;
      }
      case S.LIMIT:
        if (typeof c.value !== 'number' || c.value < 0) {
          return refusal('invalid', 'ENVELOPE/LIMIT', 'LIMIT needs a non-negative number');
        }
        out.limit = c.value;
        break;
      case S.OFFSET:
        if (typeof c.value !== 'number' || c.value < 0) {
          return refusal('invalid', 'ENVELOPE/OFFSET', 'OFFSET needs a non-negative number');
        }
        out.offset = c.value;
        break;
      case S.COUNT:
        out.count = true;
        break;
      case S.FOR: {
        if (typeof c.value !== 'string' || !caps.includes(c.value)) {
          return refusal('invalid', 'ENVELOPE/FOR', `no such capture '${String(c.value)}'`);
        }
        const clip: ForClip = { descending: false };
        for (const f of c.children ?? []) {
          if (f.symbol === S.ORDER) {
            const clause = parseOrderClause(f, key =>
              key === 'created' || key === 'updated' ? undefined
                : `FOR orders capture statements by created/updated, not '${key}'`);
            if ('symbol' in clause) return clause;
            clip.orderKey = clause.key as 'created' | 'updated';
            clip.descending = clause.descending;
          } else if (f.symbol === S.LIMIT) {
            if (typeof f.value !== 'number' || f.value < 0) {
              return refusal('invalid', 'ENVELOPE/FOR/LIMIT', 'LIMIT needs a non-negative number');
            }
            clip.limit = f.value;
          } else if (f.symbol === S.OFFSET) {
            if (typeof f.value !== 'number' || f.value < 0) {
              return refusal('invalid', 'ENVELOPE/FOR/OFFSET', 'OFFSET needs a non-negative number');
            }
            clip.offset = f.value;
          } else {
            return refusal('not-supported', `ENVELOPE/FOR/${f.symbol}`);
          }
        }
        out.forClips.set(c.value, clip);
        break;
      }
      default:
        return refusal('not-supported', `ENVELOPE/${c.symbol}`);
    }
  }
  return out;
}

interface Matched<R> {
  rec: R;
  captures: Tree[];
  capByName: Map<string, Tree>;
}

/**
 * The children of a MATCHES answer for `pattern` over `records`
 * (TOTAL + MATCH nodes, in order), or the REFUSAL tree.
 */
export function askRecords<R extends MatchRecord>(
  sem: SemTable,
  pattern: string,
  env: Tree | undefined,
  records: R[],
  ctx: MatchCtx,
  acc: RecordAccessors<R>,
): AskResult<Tree[]> {
  const { pattern: stripped, tests } = splitValueTests(pattern);
  const unsup = scanUnsupported(stripped);
  if (unsup !== null) {
    return bad(refusal('not-supported', `PATTERN/${unsup}`, `pattern feature '${unsup}' not run here`));
  }
  let stx;
  try {
    stx = parsePattern(sem, stripped);
  } catch (e) {
    return bad(refusal('invalid', 'PATTERN', (e as Error).message));
  }
  const parsedEnv = parseEnvelope(env, captureNames(stripped));
  if ('symbol' in parsedEnv) return bad(parsedEnv);

  const matched: Matched<R>[] = [];
  for (const rec of records) {
    const caps = matchTree(sem, stx, toSem(rec.tree, sem), ctx);
    if (caps === null) continue;
    if (tests.length > 0 &&
        !tests.every(tst =>
          (rec.tree.children ?? []).some(c => c.symbol === tst.field && valueTest(c.value, tst)))) {
      continue;
    }
    const capTrees: Tree[] = [];
    const capByName = new Map<string, Tree>();
    for (const cap of caps) {
      const node = cap.author !== undefined
        ? t(cap.name, cap.author)
        : t(cap.name, undefined, ...cap.nodes.map(cloneTree));
      capTrees.push(node);
      capByName.set(cap.name, node);
    }
    matched.push({ rec, captures: capTrees, capByName });
  }

  // FOR: order/limit/offset one capture's statement children
  for (const [capName, clip] of parsedEnv.forClips) {
    for (const m of matched) {
      const cap = m.capByName.get(capName);
      if (cap === undefined || cap.children === undefined) continue;
      let kids = cap.children;
      if (clip.orderKey !== undefined) {
        const dir = clip.descending ? -1 : 1;
        kids = kids.map((node, i) => ({ node, i }))
          .sort((a, b) => {
            const ta = a.node.provenance?.time ?? '';
            const tb = b.node.provenance?.time ?? '';
            const cmp = ta === tb ? a.i - b.i : ta < tb ? -1 : 1;
            return cmp * dir;
          })
          .map(x => x.node);
      }
      if (clip.offset) kids = kids.slice(clip.offset);
      if (clip.limit !== undefined) kids = kids.slice(0, clip.limit);
      cap.children = kids;
    }
  }

  if (parsedEnv.orders.length > 0) {
    const orders = parsedEnv.orders;
    const keyOf = (m: Matched<R>, key: string): TreeValue | undefined => {
      if (key === 'created') return acc.createdAt(m.rec);
      if (key === 'updated') return acc.updatedAt(m.rec);
      const cap = m.capByName.get(key);
      if (cap === undefined) return undefined;
      if (cap.value !== undefined) return cap.value;
      return cap.children?.[0]?.value;
    };
    matched.sort((a, b) => {
      for (const o of orders) {
        const ka = keyOf(a, o.key), kb = keyOf(b, o.key);
        if (ka === undefined && kb === undefined) continue;
        if (ka === undefined) return 1;
        if (kb === undefined) return -1;
        const cmp = typeof ka === 'number' && typeof kb === 'number'
          ? ka - kb
          : String(ka) < String(kb) ? -1 : String(ka) > String(kb) ? 1 : 0;
        if (cmp !== 0) return cmp * (o.descending ? -1 : 1);
      }
      const lastDir = orders[orders.length - 1].descending ? -1 : 1;
      return (a.rec.seq - b.rec.seq) * lastDir;
    });
  }

  const total = matched.length;
  let list = matched;
  if (parsedEnv.offset) list = list.slice(parsedEnv.offset);
  if (parsedEnv.limit !== undefined) list = list.slice(0, parsedEnv.limit);

  const kids: Tree[] = [];
  if (parsedEnv.count) kids.push(t(S.TOTAL, total));
  for (const m of list) {
    kids.push(matchNode(m.rec.address, acc.shapeName(m.rec), m.captures, m.rec.tree.provenance));
  }
  return ok(kids);
}
