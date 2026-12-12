/**
 * Scope — a place where signed statements live (spec section 1).
 *
 * One generic entry point on purpose: a signal is a tree, an answer is a
 * tree. `send` carries ASK / EMIT / DESCRIBE / SIGNAL / RESOLVE / CANCEL.
 * `on` attaches a listener to a live-ASK handle (the HANDLE child of a
 * MATCHES answer); the listener receives re-sent MATCHES answers when the
 * answer changes. Returns an unsubscribe function.
 */

import { type Tree } from './tree.js';

export interface Scope {
  send(signal: Tree): Promise<Tree>;
  on(handle: string, listener: (answer: Tree) => void): () => void;
}
