/**
 * candidates.ts — evaluate a PATTERN + ENVELOPE over trees the adapter
 * built itself (derived RUN trees, the home scope's ME/SCOPE instances),
 * where no `modelQuery` can go: the answer is folded from several port
 * calls, so matching happens client-side with the same rules the
 * memory scope applies — `matchTree` for the semtrex, then the
 * extracted `~`/`</>` tests, FOR clips, ORDER keys, LIMIT/OFFSET/COUNT.
 *
 * Kept deliberately parallel to `MemoryScope.runQuery` — the two
 * evaluators must agree, but neither package may import the other.
 */

import {
  type Tree, type TreeValue, t, child, get, refusal, cloneTree,
  matchNode, S,
} from '@ad4m-spec/core';
import {
  type SemTable, parsePattern, matchTree, toSem, splitValueTests,
  scanUnsupported, captureNames, valueTest, type ValueTest,
} from '@ad4m-spec/ceptr-binding';

export interface Candidate {
  /** The MATCH's INSTANCE — the run/perspective/me address. */
  address: string;
  tree: Tree;
  /** Insertion order — the stable tiebreak after the sort keys. */
  seq: number;
}

export interface MatchCtx {
  self: string;
  hasRole?: (author: string, role: string) => boolean;
}

type Res<T> = { ok: true; value: T } | { ok: false; refusal: Tree };
const ok = <T>(v: T): Res<T> => ({ ok: true, value: v });
const bad = (tree: Tree): Res<never> => ({ ok: false, refusal: tree });

interface OrderClause { key: string; descending: boolean }
interface ForClip {
  orderKey?: 'created' | 'updated';
  descending: boolean;
  limit?: number;
  offset?: number;
}
interface ParsedEnv {
  orders: OrderClause[];
  limit?: number;
  offset?: number;
  count: boolean;
  forClips: Map<string, ForClip>;
}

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

function parseEnv(env: Tree | undefined, caps: string[]): ParsedEnv | Tree {
  const out: ParsedEnv = { orders: [], count: false, forClips: new Map() };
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

const provTime = (c: Candidate): string => c.tree.provenance?.time ?? '';

/**
 * The children of a `MATCHES` answer for `pattern` over `candidates`
 * (TOTAL + MATCH nodes, in order), or the REFUSAL tree. Identical
 * post-match pipeline to the memory scope: value tests, FOR clips,
 * ORDER keys, OFFSET/LIMIT, COUNT.
 */
export function askCandidates(
  sem: SemTable,
  pattern: string,
  env: Tree | undefined,
  candidates: Candidate[],
  ctx: MatchCtx,
): Res<Tree[]> {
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
  const parsedEnv = parseEnv(env, captureNames(stripped));
  if ('symbol' in parsedEnv) return bad(parsedEnv);

  const mctx = { self: ctx.self, hasRole: ctx.hasRole };
  const matched: { rec: Candidate; captures: Tree[]; capByName: Map<string, Tree> }[] = [];
  for (const rec of candidates) {
    const caps = matchTree(sem, stx, toSem(rec.tree, sem), mctx);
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
    const keyOf = (m: typeof matched[number], key: string): TreeValue | undefined => {
      if (key === 'created') return provTime(m.rec);
      if (key === 'updated') return provTime(m.rec);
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
    kids.push(matchNode(m.rec.address, m.rec.tree.symbol, m.captures, m.rec.tree.provenance));
  }
  return ok(kids);
}
