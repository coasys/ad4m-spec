/**
 * home.ts — `createAd4mHome`: the agent's home scope over the narrow
 * AD4M client ports (agent / perspectives / neighbourhoods).
 *
 *   ASK `/ME`      -> `agent.me()` — one `ME(AGENT did)` instance
 *   ASK `/SCOPE`   -> `perspectives.all()` — the handles that carry a
 *                     `sharedUrl` (the neighbourhoods the agent joined)
 *   EMIT CREATE(SCOPE ?NAME)  -> `perspectives.add` +
 *                     `neighbourhoods.publishFromPerspective` — the
 *                     published URL is the receipt ID
 *   EMIT JOIN(ADDRESS url)    -> `neighbourhoods.joinFromUrl`
 *   EMIT LEAVE(ADDRESS url)   -> `perspectives.remove` on the handle
 *                     whose `sharedUrl` matches
 *   LIVE /SCOPE    -> kept in-process: the perspective list has no
 *                     subscription port, so the home re-evaluates after
 *                     every mutating EMIT (a real integration would hook
 *                     the SDK's `perspective.all` mirror Live — GAPS.md)
 *
 * Instances `/ME` and `/SCOPE` match against trees the home builds
 * itself — `askCandidates` is the shared evaluator (same post-match
 * rules as memory-scope). A home is single-agent: `as` refuses.
 */

import {
  type Tree, type Scope, t, child, get, refusal, receipt, S, SD,
  answerHash,
} from '@ad4m-spec/core';
import {
  type SemTable, createBindingTable, ensureSymbol,
  splitValueTests, parsePattern, patternToAst,
} from '@ad4m-spec/ceptr-binding';
import {
  type Ad4mAgentPort, type Ad4mPerspectivesPort,
  type Ad4mNeighbourhoodsPort, type PerspectiveHandleLike,
  type PerspectiveUnsignedInput,
} from './port.js';
import { capabilitiesTree } from './capabilities.js';
import { askCandidates, type Candidate } from './candidates.js';

export interface Ad4mHomeOptions {
  /** `agent.me()` — whose home this is. */
  agent: Ad4mAgentPort;
  perspectives: Ad4mPerspectivesPort;
  neighbourhoods: Ad4mNeighbourhoodsPort;
  /** The link language `publishFromPerspective` is called with —
   *  required on a real executor (the fake ignores it). */
  linkLanguage?: string;
  /** `meta` for `publishFromPerspective`. */
  meta?: PerspectiveUnsignedInput;
}

const HOME_SYMBOLS = ['ME', 'AGENT', 'SCOPE', 'ADDRESS', 'NAME', 'JOIN', 'LEAVE', 'PUBLISH'];

export function createAd4mHome(opts: Ad4mHomeOptions): Scope {
  return new Ad4mHomeScope(opts);
}

interface LiveAsk {
  handle: string;
  pattern: string;
  lastHash: string;
}

class Ad4mHomeScope implements Scope {
  private readonly ports: Ad4mHomeOptions;
  private readonly address = 'ad4m://home';
  private readonly linkLanguage: string;
  private readonly meta: PerspectiveUnsignedInput;
  private sem: SemTable = createBindingTable();
  private live = new Map<string, LiveAsk>();
  private listeners = new Map<string, Set<(answer: Tree) => void>>();
  private handleCounter = 0;
  private meDid?: string;

  constructor(opts: Ad4mHomeOptions) {
    this.ports = opts;
    this.linkLanguage = opts.linkLanguage ?? '';
    this.meta = opts.meta ?? { links: [] };
    for (const s of HOME_SYMBOLS) ensureSymbol(this.sem, s);
  }

  /** A home is one agent's own node — other agents have other homes. */
  as(agentId: string): Scope {
    const send = (signal: Tree): Promise<Tree> => Promise.resolve(
      refusal('not-allowed', signal.symbol,
        `no view for ${agentId} — another agent's home is another node`),
    );
    return { send, on: () => () => undefined };
  }

  on(handle: string, listener: (answer: Tree) => void): () => void {
    let set = this.listeners.get(handle);
    if (!set) {
      set = new Set();
      this.listeners.set(handle, set);
    }
    set.add(listener);
    return () => set!.delete(listener);
  }

  async send(signal: Tree): Promise<Tree> {
    const author = signal.provenance?.author;
    const me = await this.me();
    if (author !== undefined && author !== me) {
      return refusal('not-allowed', 'AUTHOR', `home hosts only statements by ${me}`);
    }
    try {
      switch (signal.symbol) {
        case S.ASK: return await this.onAsk(signal);
        case S.EMIT: return await this.onEmit(signal);
        case S.DESCRIBE: return this.onDescribe(signal);
        case S.CANCEL: return this.onCancel(signal);
        default:
          return refusal('not-supported', signal.symbol);
      }
    } catch (e) {
      return refusal('invalid', signal.symbol, (e as Error).message);
    }
  }

  private async me(): Promise<string> {
    if (this.meDid === undefined) this.meDid = (await this.ports.agent.me()).did;
    return this.meDid;
  }

  // ---- ASK ----

  private patternRoot(pattern: string): string | undefined {
    try {
      const { pattern: stripped } = splitValueTests(pattern);
      const ast = patternToAst(this.sem, parsePattern(this.sem, stripped));
      const root = ast.kind === 'descend' ? ast.of : ast;
      return root.kind === 'symbol' && root.symbols.length === 1
        ? root.symbols[0] : undefined;
    } catch {
      return undefined;
    }
  }

  private async onAsk(signal: Tree): Promise<Tree> {
    const patternNode = child(signal, S.PATTERN);
    if (patternNode === undefined || typeof patternNode.value !== 'string') {
      return refusal('invalid', 'ASK/PATTERN', 'a string PATTERN is required');
    }
    const pattern = patternNode.value;
    const root = this.patternRoot(pattern);
    if (root !== 'ME' && root !== 'SCOPE') {
      return refusal('not-supported', 'ASK',
        `the home answers /ME and /SCOPE — '${root ?? pattern}' is a neighbourhood ask`);
    }
    const env = child(signal, S.ENVELOPE);
    const isLive = child(signal, S.LIVE) !== undefined;
    const candidates = await this.candidates(root);
    const r = askCandidates(this.sem, pattern, env, candidates, { self: await this.me() });
    if (!r.ok) return r.refusal;
    if (!isLive) return t(S.MATCHES, undefined, ...r.value);
    const handle = `live-${++this.handleCounter}`;
    this.live.set(handle, { handle, pattern, lastHash: answerHash(t(S.MATCHES, undefined, ...r.value)) });
    return t(S.MATCHES, undefined, t(S.HANDLE, handle), ...r.value);
  }

  private async candidates(root: string): Promise<Candidate[]> {
    if (root === 'ME') {
      const did = await this.me();
      return [{
        address: 'me://self', seq: 0,
        tree: {
          symbol: 'ME', children: [t('AGENT', did)],
          provenance: { author: did, time: '' },
        },
      }];
    }
    const handles = await this.ports.perspectives.all();
    return handles
      .filter(h => h.sharedUrl !== undefined)
      .map((h, i) => {
        const kids: Tree[] = [t('ADDRESS', h.sharedUrl!)];
        if (h.name !== undefined) kids.push(t(SD.NAME, h.name));
        return {
          address: h.sharedUrl!, seq: i,
          tree: { symbol: 'SCOPE', children: kids },
        };
      });
  }

  // ---- EMIT ----

  private async onEmit(signal: Tree): Promise<Tree> {
    const ops = (signal.children ?? []).filter(c => c.symbol !== S.SCOPE);
    const ids: string[] = [];
    for (const op of ops) {
      const r = await this.homeOp(op, ids);
      if (r !== undefined) return r;
    }
    const changed = await this.refreshLive();
    void changed;
    return receipt(...ids);
  }

  private async homeOp(op: Tree, ids: string[]): Promise<Tree | undefined> {
    switch (op.symbol) {
      case S.CREATE: {
        const first = op.children?.[0];
        if (first?.symbol !== 'SCOPE') {
          return refusal('not-supported', `EMIT/CREATE/${first?.symbol ?? '?'}`,
            'the home creates SCOPEs (neighbourhoods) only');
        }
        const name = get(first, SD.NAME);
        if (name !== undefined && typeof name !== 'string') {
          return refusal('invalid', 'CREATE/SCOPE/NAME', 'NAME takes a string');
        }
        const handle = await this.ports.perspectives.add(name ?? '');
        const url = await this.ports.neighbourhoods.publishFromPerspective(
          handle.uuid, this.linkLanguage, this.meta);
        ids.push(url);
        return undefined;
      }
      case 'JOIN': {
        const addr = get(op, S.ADDRESS);
        if (typeof addr !== 'string') {
          return refusal('invalid', 'JOIN/ADDRESS', 'JOIN needs an ADDRESS');
        }
        const joined = (await this.ports.perspectives.all())
          .some(h => h.sharedUrl === addr);
        if (joined) {
          return refusal('already-exists', 'JOIN/ADDRESS', `already a member of ${addr}`);
        }
        try {
          await this.ports.neighbourhoods.joinFromUrl(addr);
        } catch (e) {
          return refusal(errorKind(e), 'JOIN/ADDRESS', (e as Error).message);
        }
        ids.push(addr);
        return undefined;
      }
      case 'LEAVE': {
        const addr = get(op, S.ADDRESS);
        if (typeof addr !== 'string') {
          return refusal('invalid', 'LEAVE/ADDRESS', 'LEAVE needs an ADDRESS');
        }
        const handle = (await this.ports.perspectives.all())
          .find(h => h.sharedUrl === addr);
        if (handle === undefined) {
          return refusal('not-found', 'LEAVE/ADDRESS', `not a member of ${addr}`);
        }
        try {
          await this.ports.perspectives.remove(handle.uuid);
        } catch (e) {
          return refusal(errorKind(e), 'LEAVE/ADDRESS', (e as Error).message);
        }
        ids.push(addr);
        return undefined;
      }
      case 'PUBLISH':
        return refusal('not-supported', 'EMIT/PUBLISH',
          'a neighbourhood exists the moment it is published — nothing to publish it to');
      default:
        return refusal('not-supported', `EMIT/${op.symbol}`);
    }
  }

  /** Re-answer live asks after a mutation — the perspective list has
   *  no update channel of its own. */
  private async refreshLive(): Promise<void> {
    for (const live of [...this.live.values()]) {
      const root = this.patternRoot(live.pattern);
      if (root === undefined) continue;
      const r = askCandidates(
        this.sem, live.pattern, undefined, await this.candidates(root),
        { self: await this.me() });
      if (!r.ok) continue;
      const h = answerHash(t(S.MATCHES, undefined, ...r.value));
      if (h === live.lastHash) continue;
      live.lastHash = h;
      const pushed = t(S.MATCHES, undefined, t(S.HANDLE, live.handle), ...r.value);
      for (const l of this.listeners.get(live.handle) ?? []) l(pushed);
    }
  }

  private onCancel(signal: Tree): Tree {
    const handle = child(signal, S.HANDLE);
    if (handle === undefined || typeof handle.value !== 'string'
        || (signal.children ?? []).length !== 1) {
      return refusal('invalid', 'CANCEL', 'CANCEL takes exactly one HANDLE');
    }
    if (!this.live.delete(handle.value)) {
      return refusal('invalid', 'CANCEL/HANDLE', `no live ask '${handle.value}'`);
    }
    return t(S.RECEIPT, undefined, t(S.HANDLE, handle.value));
  }

  private onDescribe(_signal: Tree): Tree {
    const symbolTable = t(S.SYMBOL_TABLE, undefined,
      ...['ME', 'AGENT', 'SCOPE', 'ADDRESS', 'NAME'].map(s => t('SYMBOL', s)));
    const dna = t(S.SOCIAL_DNA, undefined, symbolTable);
    return t('DESCRIPTION', undefined, dna, capabilitiesTree({ home: true }));
  }
}

function errorKind(e: unknown): import('@ad4m-spec/core').RefusalKind {
  const k = (e as { data?: { kind?: string } })?.data?.kind;
  switch (k) {
    case 'notFound': case 'not-found': case 'neighbourhoodNotFound':
    case 'expressionNotFound': case 'perspectiveNotFound':
      return 'not-found';
    case 'alreadyExists': case 'already-exists': return 'already-exists';
    case 'notSupported': case 'not-supported': case 'unknownLanguage':
      return 'not-supported';
    case 'unavailable': case 'offline': return 'unavailable';
    case 'timeout': return 'timeout';
    case 'notAllowed': case 'unauthorized': return 'not-allowed';
    default: return 'invalid';
  }
}

export type { PerspectiveHandleLike };
