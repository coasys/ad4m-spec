/**
 * @ad4m-spec/language-bridge — a spec `Scope` over an AD4M link
 * language, unchanged: EMIT commits a PerspectiveDiff, inbound diffs
 * feed a local pool, ASK/LIVE answer from the pool's folded trees.
 *
 *   `LinkLanguagePort`     the link language interface as a port
 *                          (docs-src/ad4m-lang.wit — see file:line cites
 *                          in link-language.ts)
 *   `portFromModule`       flat-export language module -> port
 *   `createLinkLanguageScope`  the Scope
 *   `LinkPool`             the local link set + tree fold
 *   `LinkLanguageRoom` + `InMemoryLinkLanguage`
 *                          an in-memory language for tests
 */

export {
  type LinkData, type LinkProof, type LinkExpression,
  type PerspectiveDiff, type PerspectiveExpression,
  type LinkLanguagePort, type LinkLanguageModule,
  portFromModule,
} from './link-language.js';

export {
  LinkPool, linkKey, linkProvenance,
  SHAPE_DEF_PREDICATE, TYPE_PREDICATE,
  type ShapeRecord, type PoolRecord,
} from './pool.js';

export { planEmit, type SignFn, type PlanCtx } from './plan.js';

export {
  createLinkLanguageScope, LinkLanguageScope,
  type LinkLanguageScopeOptions, type LinkReplica,
} from './scope.js';

export { LinkLanguageRoom, InMemoryLinkLanguage } from './in-memory.js';
