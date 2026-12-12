/**
 * capabilities.ts — the CAPABILITIES subtree DESCRIBE answers, written by
 * hand (as the spec prescribes) and meant to be TRUTHFUL for this
 * adapter, not copied from memory-scope:
 *
 *   - no REPETITION, no WALK: a ModelQuery cannot express them; only the
 *     `*<c:X>` star-capture idiom is supported (named STAR_CAPTURE here).
 *   - LEVELS: AD4M links are signed expressions — `SIGNED` is honest.
 *   - ENFORCEMENT 'server': the local executor validates every write
 *     against the registered SHACL shapes (the spec's `server|peers`
 *     choice has no exact cell for a local enforcing store — see GAPS).
 */

import { t, S } from '@ad4m-spec/core';
import type { Tree } from '@ad4m-spec/core';

export function capabilitiesTree(): Tree {
  return t(S.CAPABILITIES, undefined,
    t(S.PATTERN, undefined,
      ...['SEQUENCE', 'ALTERNATION', 'NEGATION', 'ANY',
          'VALUE_SET', 'CAPTURES', 'PROVENANCE', 'STAR_CAPTURE',
          'CONTAINS', 'RANGES'].map(s => t(s))),
    t(S.ENVELOPE, undefined,
      t(S.ORDER), t(S.LIMIT), t(S.OFFSET), t(S.COUNT),
      t('MULTI_ORDER'), t('PER_CAPTURE')),
    t(S.LIVE), t(S.EXPECT),
    t('LEVELS', undefined, t('SIGNED')),
    t('ENFORCEMENT', 'server'));
}
