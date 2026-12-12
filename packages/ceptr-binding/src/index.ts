/**
 * @ad4m-spec/ceptr-binding — the ONLY package allowed to import ceptr-js
 * (GPL-3.0). Converts core Trees <-> SemNodes, builds SemTables from MODEL
 * trees, normalizes spec-notation patterns and runs them.
 */

export {
  PROTOCOL_SYMBOLS, createBindingTable, ensureSymbol, installModelSymbols,
} from './semtable.js';

export { toSem, fromSem } from './convert.js';

export {
  scanUnsupported, normalizePattern, captureNames, parsePattern, matchTree,
  splitValueTests, valueTest, type ValueTest,
  type MatchCapture,
} from './pattern.js';

export { patternToAst, type PatternAst, type ProvTest } from './pattern-ast.js';

export type { SemTable } from 'ceptr-js';
