/**
 * capabilities.ts — the CAPABILITIES subtree DESCRIBE answers, written by
 * hand (as the spec prescribes) and meant to be TRUTHFUL for this
 * adapter, not copied from memory-scope:
 *
 *   - no REPETITION, no WALK: a ModelQuery cannot express them; only the
 *     `*<c:X>` star-capture idiom is supported (named STAR_CAPTURE here).
 *   - FLOW is claimed: installs go through `addFlow`, runs through the
 *     hard-wired FlowInstance class, moves through the flow calls.
 *   - MULTI_AGENT only when `viewFor` is wired: the executor signs as
 *     its own agent — a second agent needs a second connection.
 *   - SIGNAL only when a neighbourhood port is present; RESOLVE(MEM)
 *     only when an expression port is (PUT/GET map to
 *     expression.create/get — the fake hosts `mem`).
 *   - LEVELS: AD4M links are signed expressions — `SIGNED` is honest.
 *   - ENFORCEMENT 'server': the local executor validates every write
 *     against the registered SHACL shapes (the spec's `server|peers`
 *     choice has no exact cell for a local enforcing store — see GAPS).
 */

import { t, S } from '@ad4m-spec/core';
import type { Tree } from '@ad4m-spec/core';

export interface CapabilityOpts {
  multiAgent?: boolean;
  signal?: boolean;
  resolve?: boolean;
  home?: boolean;
}

export function capabilitiesTree(opts: CapabilityOpts = {}): Tree {
  return t(S.CAPABILITIES, undefined,
    t(S.PATTERN, undefined,
      ...['SEQUENCE', 'ALTERNATION', 'NEGATION', 'ANY',
          'VALUE_SET', 'CAPTURES', 'PROVENANCE', 'STAR_CAPTURE',
          'CONTAINS', 'RANGES'].map(s => t(s))),
    t(S.ENVELOPE, undefined,
      t(S.ORDER), t(S.LIMIT), t(S.OFFSET), t(S.COUNT),
      t('MULTI_ORDER'), t('PER_CAPTURE')),
    t(S.LIVE), t(S.EXPECT),
    t('FLOW'), t('OPEN_TRANSITIONS'),
    ...(opts.multiAgent ? [t('MULTI_AGENT')] : []),
    ...(opts.signal ? [t(S.SIGNAL)] : []),
    ...(opts.resolve ? [t(S.RESOLVE, undefined, t('MEM'))] : []),
    ...(opts.home ? [t('HOME')] : []),
    t('LEVELS', undefined, t('SIGNED')),
    t('ENFORCEMENT', 'server'));
}
