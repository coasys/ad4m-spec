/**
 * @ad4m-spec/adapter-ad4m — a spec `Scope` over an AD4M perspective.
 *
 * Experimental: built to find out what does not fit between the
 * holon-access spec and today's AD4M JS client. Passing its tests proves
 * the translation layer, NOT the executor — see test/fake-perspective.ts
 * and GAPS.md.
 */

export { createAd4mScope, type Ad4mScopeOptions } from './scope.js';
export { createAd4mHome, type Ad4mHomeOptions } from './home.js';
export {
  type Ad4mPerspectivePort, type Ad4mPerspectiveClientPort,
  type Ad4mNeighbourhoodPort, type Ad4mExpressionPort,
  type Ad4mAgentPort, type Ad4mPerspectivesPort, type Ad4mNeighbourhoodsPort,
  type PerspectiveHandleLike, type PerspectiveUnsignedInput,
  type PerspectiveExpressionLike, type ExpressionRenderedLike,
  type MutateOp, type ParentRef, type Returns, type MutateOptions,
  type PerspectiveMutateResult, type RegisterResult,
  type ShapeJson, type PropertyShapeJson, type Ad4mShapeAction, type Ad4mLink,
  type Subscribed, type QueryUpdate, type QueryLagged,
  type SHACLShapeLike, type SHACLFlowLike, type RegisteredShapeLike,
  type FlowStateEntry, type FlowOutputRef, type FlowFireOutcome, type FlowProposeResult,
  type CallOptions,
} from './port.js';
export {
  shapeDefToShapeJson, shapeJsonToShapeDef, encodeLiteral, decodeLiteral, localName,
  ShapeCatalog, entryFromDef,
  shapeUri, specNameFromShapeUri, applyOrder, orderPropName, ORDER_SUFFIX,
  isOrderProperty, isFlagProperty, TYPE_FLAG_PREDICATE, TYPE_FLAG_NAME,
  type FieldMeta, type ShapeEntry,
} from './shapes.js';
export {
  patternToModelQuery,
  type TranslatedQuery, type ModelQueryJson, type WhereClause, type WhereOps,
  type CapturePlan,
} from './query.js';
export { emitToOps, type EmitPlan, type ShapeInstall, type ResolveClass } from './emit.js';
export { rowsToMatches } from './rows.js';
export { capabilitiesTree } from './capabilities.js';
export { askToModelQuery, resultToMatches, AQ, type AskModelQuery, type AskOpts } from './ask.js';
export { semtrexToQuery } from './ask-semtrex.js';
