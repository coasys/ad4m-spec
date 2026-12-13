/**
 * SemTable construction for the binding.
 *
 * Symbol lookup in ceptr-js is by *name* through the SemTable: the parser
 * resolves every LABEL in a pattern (shape symbols, field symbols, capture
 * names, by:<NAME> captures) to a SemanticID. We therefore register:
 *   - the protocol symbols (signal/answer/social-DNA vocabulary),
 *   - shape symbols and field symbols from installed SHAPE trees,
 *   - capture names found in a pattern before parsing it.
 */

import { createBaseSemTable, NULL_STRUCTURE, type SemTable, type SemanticID } from 'ceptr-js';
import { type Tree, children, get, SD, symbolName } from '@ad4m-spec/core';

/**
 * Signal/answer/definition vocabulary. Registered so signal trees and
 * definition trees convert cleanly and so patterns may mention them.
 */
export const PROTOCOL_SYMBOLS: readonly string[] = [
  // signals + answers
  'ASK', 'EMIT', 'DESCRIBE', 'SIGNAL', 'RESOLVE', 'CANCEL',
  'MATCHES', 'MATCH', 'INSTANCE', 'SHAPE', 'REFUSAL', 'KIND', 'WHAT', 'MESSAGE',
  'RECEIPT', 'ID', 'DESCRIPTION', 'SOCIAL_DNA', 'CAPABILITIES', 'SYMBOL_TABLE', 'SYMBOL',
  // signal parts
  'SCOPE', 'PATTERN', 'ENVELOPE', 'ORDER', 'KEY', 'DIRECTION', 'LIMIT', 'OFFSET',
  'COUNT', 'FOR', 'LIVE', 'HANDLE', 'TOTAL', 'BATCH', 'EXPECT', 'HASH',
  'CREATE', 'UPDATE', 'DELETE', 'SET', 'ADD', 'REMOVE',
  // social DNA
  'NAME', 'PROPERTY', 'TYPE', 'REQUIRED', 'RESOLVE_VIA', 'RELATION', 'MANY',
  'INTERPRETATION_HINT', 'FLOW', 'VIEW', 'READ', 'WRITABLE_BY',
  // flow emit ops + home-scope verbs (spec section 5; not run by memory-scope)
  'PROPOSE', 'ACCEPT', 'REJECT', 'RUN', 'PROPOSAL', 'TO_STATE', 'RATIONALE', 'OUTPUTS',
  'JOIN', 'PUBLISH', 'LEAVE', 'URI', 'GET', 'PUT', 'VALUE',
  'TAG', 'TO', 'PAYLOAD', 'AGENT', 'ME', 'ADDRESS', 'LOCAL', 'SHARED', 'MEMBER', 'LANGUAGE', 'PROFILE', 'ENTRY', 'SOURCE',
  // flow definition vocabulary (spec section 4)
  'INPUT_TYPES', 'STATE', 'TRANSITION', 'ACTION_NAME', 'FROM_STATE',
  'ACTIONS', 'ACTION', 'REQUIRES', 'CONSENSUS_RULE', 'N', 'FROM_ROLE',
  'PROPOSER', 'ACCEPTED_BY',
  // derived RUN-tree vocabulary (open transitions, spec section 8)
  'OPEN_TRANSITION', 'MAY_PROPOSE', 'MAY_ACCEPT',
];

/** A SemTable with ceptr-js base defs + the protocol vocabulary. */
export function createBindingTable(): SemTable {
  const sem = createBaseSemTable();
  for (const name of PROTOCOL_SYMBOLS) ensureSymbol(sem, name);
  return sem;
}

/** Define `name` if unknown; returns its SemanticID either way. */
export function ensureSymbol(sem: SemTable, name: string): SemanticID {
  const existing = sem.symbolByName(name);
  if (existing) return existing;
  return sem.defineSymbol(0, NULL_STRUCTURE, name);
}

/**
 * Register the symbols a SHAPE definition tree introduces:
 * shape NAME upper-cased -> TASK, property/relation NAMEs upper-cased
 * -> TITLE, COMMENTS, ...
 */
export function installShapeSymbols(sem: SemTable, shapeDef: Tree): void {
  const name = get(shapeDef, SD.NAME);
  if (typeof name === 'string') ensureSymbol(sem, symbolName(name));
  for (const p of children(shapeDef, SD.PROPERTY)) {
    const n = get(p, SD.NAME);
    if (typeof n === 'string') ensureSymbol(sem, symbolName(n));
  }
  for (const r of children(shapeDef, SD.RELATION)) {
    const n = get(r, SD.NAME);
    if (typeof n === 'string') ensureSymbol(sem, symbolName(n));
  }
}
