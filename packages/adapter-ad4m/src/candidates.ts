/**
 * candidates.ts — evaluate a PATTERN + ENVELOPE over trees the adapter
 * built itself (derived RUN trees, the home scope's ME/SCOPE instances),
 * where no `modelQuery` can go: the answer is folded from several port
 * calls, so matching happens client-side with the shared pipeline
 * (`ceptr-binding`'s `askRecords` — the same rules the memory scope
 * applies: semtrex match, `~`/`</>` tests, FOR clips, ORDER keys,
 * LIMIT/OFFSET/COUNT).
 */

import { type Tree } from '@ad4m-spec/core';
import { type SemTable, askRecords } from '@ad4m-spec/ceptr-binding';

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

/**
 * The children of a `MATCHES` answer for `pattern` over `candidates`
 * (TOTAL + MATCH nodes, in order), or the REFUSAL tree.
 */
export function askCandidates(
  sem: SemTable,
  pattern: string,
  env: Tree | undefined,
  candidates: Candidate[],
  ctx: MatchCtx,
): Res<Tree[]> {
  const provTime = (c: Candidate): string | undefined => c.tree.provenance?.time;
  return askRecords(sem, pattern, env, candidates, ctx, {
    createdAt: provTime,
    updatedAt: provTime,
    shapeName: c => c.tree.symbol,
  });
}
