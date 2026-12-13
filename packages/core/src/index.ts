/**
 * @ad4m-spec/core — language-neutral core for holon access.
 *
 * MIT licensed, zero runtime dependencies, and deliberately free of any
 * ceptr-js import (ceptr-js is GPL-3.0; only @ad4m-spec/ceptr-binding may
 * touch it).
 */

export {
  type Tree, type TreeValue, type Provenance,
  t, tp, provenance, child, children, get,
  cloneTree, treeEqual, answerHash,
} from './tree.js';

export { type Scope } from './scope.js';

export {
  S, type RefusalKind,
  type OrderSpec, type EnvelopeSpec, envelope,
  ask, cancel, describe, emit, emitBatch, create, update, del, expect,
  type ExpectSpec, type Field,
  refusal, receipt, matches, matchNode,
  isRefusal, refusalKind, refusalWhat, refusalMessage,
  isMatches, matchList, matchAddress, matchShape, matchCapture, capturesOf,
  handleOf, totalOf, receiptIds,
} from './signals.js';

export {
  SD, type FieldType, FIELD_TYPES, symbolName,
  type ReadRule, READ_RULES, type ReadRuleDef,
  property, relation, shape,
  shapeName, shapeHint, classIriOf, propertiesOf, relationsOf, fieldSymbols, requiredFields,
  type PropertyDef, type RelationDef,
  type FlowTree, type ViewTree,
  type FlowDef, type FlowStateDef, type FlowTransitionDef, type FlowDefError,
  readFlowDef, initialFlowState, flowStateOf, flowTransition, actionOpOf,
} from './social-dna.js';

export {
  type FoldVote, type FoldAtom, type FoldRule, type FoldSettledEdge,
  type FoldContention, type FoldResult, type FoldInput, foldFlowRun,
} from './flow-fold.js';
