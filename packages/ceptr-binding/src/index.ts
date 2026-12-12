/**
 * @ad4m-spec/ceptr-binding — the ONLY package allowed to import ceptr-js
 * (GPL-3.0). Converts core Trees <-> SemNodes, builds SemTables from SHAPE
 * trees, normalizes spec-notation patterns and runs them.
 */

export {
  PROTOCOL_SYMBOLS, createBindingTable, ensureSymbol, installShapeSymbols,
} from './semtable.js';

export { toSem, fromSem } from './convert.js';

export {
  scanUnsupported, normalizePattern, captureNames, parsePattern, matchTree,
  splitValueTests, valueTest, type ValueTest,
  type MatchCapture,
} from './pattern.js';

export { patternToAst, type PatternAst, type ProvTest } from './pattern-ast.js';

export {
  parseEnvelope, askRecords,
  type OrderClause, type ForClip, type ParsedEnvelope,
  type MatchRecord, type MatchCtx, type RecordAccessors, type AskResult,
} from './postmatch.js';

export type { SemTable } from 'ceptr-js';
