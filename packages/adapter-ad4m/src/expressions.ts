/**
 * expressions.ts — RESOLVE payload codec: spec trees ↔ AD4M expression
 * content (`expression.create` takes a string, `expression.get` gives
 * back `data`). Shared by the perspective scope and the home scope.
 */

import { type Tree } from '@ad4m-spec/core';

/** What `expression.create` is handed for a PUT payload: a `JSON <text>`
 *  node is the language's own content (a file-storage language reads
 *  `{data_base64, name, file_type}`, not a tree), any other tree is
 *  stored as its JSON. */
export function expressionContent(payload: Tree): string {
  if (payload.symbol === 'JSON' && typeof payload.value === 'string'
      && (payload.children ?? []).length === 0) return payload.value;
  return JSON.stringify(payload);
}

/** An expression's data back as a tree: stored trees come back as they
 *  were; any other content rides a `JSON <text>` node. */
export function expressionTree(data: unknown): Tree {
  let text = typeof data === 'string' ? data : JSON.stringify(data ?? null);
  try {
    let parsed = JSON.parse(text) as unknown;
    // A language that stores text (`literal`) hands it back JSON-encoded once more.
    if (typeof parsed === 'string') {
      text = parsed;
      try { parsed = JSON.parse(parsed) as unknown; } catch { return { symbol: 'JSON', value: text }; }
    }
    if (parsed !== null && typeof parsed === 'object' && typeof (parsed as Tree).symbol === 'string') {
      return parsed as Tree;
    }
  } catch { /* not JSON: carried as text */ }
  return { symbol: 'JSON', value: text };
}
