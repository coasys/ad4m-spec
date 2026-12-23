/**
 * conformance.test.ts — the shared spec vectors against a scope on the
 * in-memory link language (one fresh room + language + scope per vector).
 *
 * Capability-gated vectors skip themselves (flows, HOME, RESOLVE — the
 * port cannot express them). Vectors whose EXPECTATIONS are adapter-
 * shaped are excluded below with a reason — listed, not hidden.
 */

import { runConformance } from '@ad4m-spec/conformance';
import {
  createLinkLanguageScope, portFromModule,
  LinkLanguageRoom, InMemoryLinkLanguage,
} from '../src/index.js';

/** Vectors this scope does not run, each with the reason why. */
export const EXCLUDE: Record<string, string> = {
  '30-describe.json':
    'the expected DESCRIPTION is the reference scope\'s exact '
    + 'capability list (FLOW, OPEN_TRANSITIONS, EXECUTED_ACTIONS, '
    + 'RESOLVE/MEM). A link language cannot express those, and the '
    + 'matcher wants the list verbatim — the bridge declares the '
    + 'smaller set it honestly supports. DESCRIBE\'s shape/symbol '
    + 'table and capability grammar are covered by the unit tests.',
  '67-adapter-refusals.json':
    "pinned to adapter-ad4m's refusal surface (scalar REMOVE F=v, string "
    + 'ranges refused on the executor). Links express both — the bridge '
    + 'answers these probes with RECEIPT/matches, which the vector would '
    + 'read as failure. The refusals it does check (unknown shape, bad '
    + 'field) are covered by vectors 27-29.',
};

runConformance('language-bridge', async () => {
  const room = new LinkLanguageRoom();
  const lang = new InMemoryLinkLanguage(room, 'did:test:alice');
  const { port, emitPerspectiveDiff } = portFromModule(lang);
  lang.setEmitter(emitPerspectiveDiff);
  lang.init();
  // vector 20 hashes the reference scope's addresses
  let n = 0;
  return createLinkLanguageScope({ agent: 'did:test:alice', port, mint: () => `mem://${++n}` });
}, { only: (_v, file) => !(file in EXCLUDE) });
