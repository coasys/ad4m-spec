/**
 * weave-api.ts — the `SemTreeServices` surface of `@theweave/api`
 * (MIT) as on Eric Harris-Braun's Moss branch `semtree` @ 9bfea31
 * (libs/api/src/api.ts L349-360, libs/api/src/types.ts L900-913).
 *
 * Re-declared here (interface only) so this package does not depend on
 * an unpublished branch. No Moss host code (CAL-1.0) is copied: the
 * in-process host in host.ts is written from the interface contract and
 * the behaviour described in the commit message.
 */
import type { SemNodeJSON } from 'ceptr-js';

export type UnsubscribeFunction = () => void;

/** Serializable form of SemTable definitions for cross-iframe transport. */
export interface SemTableDefsJSON {
  symbols: Array<{ label: string; structureLabel: string }>;
  structures: Array<{ label: string; partLabels: string[] }>;
}

/** Event delivered to a subscriber when a published tree matches. */
export interface SemTreeDataEvent {
  subscriptionId: string;
  tree: SemNodeJSON;
  defs: SemTableDefsJSON;
  sourceAppletId: string;
  topic?: string;
}

export interface SemTreeServices {
  registerDefinitions: (defs: SemTableDefsJSON) => Promise<void>;
  publishTree: (tree: SemNodeJSON, topic?: string) => Promise<void>;
  subscribeByPattern: (patternStr: string, topic?: string) => Promise<string>;
  unsubscribe: (subscriptionId: string) => Promise<void>;
  onSemTreeData: (callback: (data: SemTreeDataEvent) => void) => UnsubscribeFunction;
}
