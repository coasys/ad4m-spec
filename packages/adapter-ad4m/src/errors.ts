/**
 * errors.ts — executor errors → spec REFUSALs, for the perspective scope.
 *
 * AD4M client calls throw; the spec answers every signal with a tree.
 * `errorKind` maps the executor's `data.kind` onto a REFUSAL kind,
 * `errorMessage` keeps the executor's own kind in the message, and
 * `mutateRetrying` re-sends a `mutate` the executor rejected only
 * because a concurrent write moved its links (409 `concurrentWrite`).
 *
 * The home scope (home.ts) keeps its own, smaller `homeErrorKind`: its
 * ports raise a different set of kinds (perspective/neighbourhood
 * lookups), and the two maps are not identical.
 */

import { type Tree, get } from '@ad4m-spec/core';

/** Executor `data.kind` → REFUSAL kind; anything unknown is `invalid`
 *  with the executor's own kind left in the message. The flow refusal
 *  union (`FlowRefusal` — core/src/generated/api/FlowRefusal.ts)
 *  lands here: `no-instance`/`no-proposal` are `not-found`, the move
 *  refusals are `not-allowed`. */
export function errorKind(e: unknown): import('@ad4m-spec/core').RefusalKind {
  const k = (e as { data?: { kind?: string } })?.data?.kind;
  switch (k) {
    case 'notFound': case 'no-instance': case 'no-proposal': case 'not-found':
    case 'expressionNotFound':
      return 'not-found';
    case 'alreadyExists': case 'already-exists':
      return 'already-exists';
    case 'timeout': return 'timeout';
    case 'unavailable': case 'offline': return 'unavailable';
    case 'notAllowed': case 'unauthorized': case 'forbidden':
    // the FlowRefusal move refusals:
    case 'not-reachable': case 'guard-unmet': case 'contested':
    case 'not-terminal': case 'different-outputs': case 'stale-proposal':
    case 'not-engine-visible': case 'evidence-unreproducible':
    case 'not-your-proposal': case 'output-not-instance':
    case 'outputs-uncommitted': case 'outputs-mismatch':
      return 'not-allowed';
    case 'notSupported': case 'not-supported':
    case 'unknownLanguage': case 'languageNotInstalled': case 'unsupportedUrl':
      return 'not-supported';
    default: return 'invalid';
  }
}

export function errorMessage(e: unknown): string {
  const err = e as { data?: { kind?: string }; message?: string };
  const kind = err?.data?.kind;
  return kind !== undefined ? `${kind}: ${err.message ?? ''}` : (err?.message ?? String(e));
}

/** The message part of a REFUSAL tree (for rewrapping). */
export function refusalMessage(refusalTree: Tree): string {
  return (get(refusalTree, 'MESSAGE') as string) ?? '';
}

/** The executor's `concurrentWrite` (409): another write changed links a
 *  `set` replaced while the call ran, and nothing was written. The call
 *  says to send it again; an EMIT is not conditional (EXPECT was checked
 *  before), so it is sent again, a few times, with a growing pause. */
export async function mutateRetrying<R>(call: () => Promise<R>, tries = 5): Promise<R> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call();
    } catch (e) {
      const text = `${(e as { data?: { kind?: string } })?.data?.kind ?? ''} ${(e as Error)?.message ?? ''}`;
      if (attempt >= tries || !/concurrentWrite|Another write changed/.test(text)) throw e;
      await new Promise(r => setTimeout(r, 40 * 2 ** attempt + Math.random() * 40));
    }
  }
}
