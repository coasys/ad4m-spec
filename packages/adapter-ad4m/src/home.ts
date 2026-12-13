/**
 * home.ts — `createAd4mHome`: the agent's home scope over the narrow
 * AD4M client ports (agent / perspectives / neighbourhoods).
 *
 *   ASK `/ME`      -> `agent.me()` — one `ME(AGENT did)` instance
 *   ASK `/SCOPE`   -> `perspectives.all()` — every perspective, as
 *                     `SCOPE(ADDRESS, LOCAL, ?SHARED, ?NAME, ?STATE,
 *                     MEMBER…)`. ADDRESS = the `sharedUrl` when there is
 *                     one, else LOCAL; LOCAL = `ad4m://perspective/<uuid>`
 *                     (never changes); SHARED = it backs a neighbourhood;
 *                     STATE = the sync state; MEMBER = `otherAgents`,
 *                     only when the pattern names MEMBER (one call per
 *                     shared scope)
 *   ASK `/PROFILE(AGENT="did")` -> `agent.byDID` (or `agent.me()` for
 *                     this agent) — `PROFILE(AGENT, ENTRY(SOURCE, KEY,
 *                     VALUE)…)`, one ENTRY per public-perspective link
 *   EMIT CREATE(SCOPE ?NAME ?LOCAL) -> `perspectives.add`; without
 *                     LOCAL also published (as PUBLISH) — the receipt ID
 *                     is the URL, with LOCAL the local address
 *   EMIT PUBLISH(ADDRESS, ?LANGUAGE) -> a link language
 *                     (`linkLanguageFor(name, LANGUAGE-as-template)`, else
 *                     LANGUAGE, else `linkLanguage`) +
 *                     `neighbourhoods.publishFromPerspective`; ID = URL
 *   EMIT JOIN(ADDRESS url)    -> `neighbourhoods.joinFromUrl`
 *   EMIT LEAVE(ADDRESS)       -> `perspectives.remove` on the handle
 *                     with that LOCAL or shared address
 *   EMIT PROFILE(ENTRY…)      -> the public perspective becomes exactly
 *                     these links: `agent.mutatePublicPerspective` with the
 *                     diff (else `updatePublicPerspective`)
 *   RESOLVE GET/PUT           -> `expression.get`/`expression.create`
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
import { expressionContent, expressionTree } from './expressions.js';
import type { Ad4mExpressionPort, Ad4mLink } from './port.js';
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
  /** A fresh link language for a scope about to be published — on a
   *  real executor `languages.applyTemplateAndPublish(template,
   *  {uid, name})`, so every neighbourhood has its own network. Wins
   *  over `linkLanguage`. */
  linkLanguageFor?: (name: string, template?: string) => Promise<string>;
  /** Expression client for RESOLVE (files, profile images). */
  expressions?: Ad4mExpressionPort;
}

const HOME_SYMBOLS = ['ME', 'AGENT', 'SCOPE', 'ADDRESS', 'NAME', 'JOIN', 'LEAVE', 'PUBLISH',
  'LOCAL', 'SHARED', 'STATE', 'MEMBER', 'LANGUAGE', 'PROFILE', 'ENTRY', 'SOURCE', 'VALUE'];
const LOCAL_PREFIX = 'ad4m://perspective/';
const localOf = (uuid: string) => `${LOCAL_PREFIX}${uuid}`;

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
        case S.RESOLVE: return await this.onResolve(signal);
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
    if (root !== 'ME' && root !== 'SCOPE' && root !== 'PROFILE') {
      return refusal('not-supported', 'ASK',
        `the home answers /ME, /SCOPE and /PROFILE — '${root ?? pattern}' is a neighbourhood ask`);
    }
    const env = child(signal, S.ENVELOPE);
    const isLive = child(signal, S.LIVE) !== undefined;
    const candidates = await this.candidates(root, pattern);
    const r = askCandidates(this.sem, pattern, env, candidates, { self: await this.me() });
    if (!r.ok) return r.refusal;
    if (!isLive) return t(S.MATCHES, undefined, ...r.value);
    const handle = `live-${++this.handleCounter}`;
    this.live.set(handle, { handle, pattern, lastHash: answerHash(t(S.MATCHES, undefined, ...r.value)) });
    return t(S.MATCHES, undefined, t(S.HANDLE, handle), ...r.value);
  }

  private async candidates(root: string, pattern = ''): Promise<Candidate[]> {
    if (root === 'PROFILE') return this.profileCandidates(pattern);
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
    const wantMembers = /\bMEMBER\b/.test(pattern) && this.ports.neighbourhoods.otherAgents !== undefined;
    return Promise.all(handles.map(async (h, i) => {
      const local = localOf(h.uuid);
      const shared = h.sharedUrl ?? undefined;
      const kids: Tree[] = [t('ADDRESS', shared ?? local), t('LOCAL', local)];
      if (shared !== undefined) kids.push(t('SHARED'));
      if (h.name !== undefined && h.name !== null) kids.push(t(SD.NAME, h.name));
      if (typeof h.state === 'string') kids.push(t('STATE', h.state));
      if (wantMembers && shared !== undefined) {
        try {
          for (const m of await this.ports.neighbourhoods.otherAgents!(h.uuid)) kids.push(t('MEMBER', m));
        } catch { /* membership unknown: no MEMBER children */ }
      }
      return { address: local, seq: i, tree: { symbol: 'SCOPE', children: kids } };
    }));
  }

  /** `/PROFILE(AGENT="did")` — the agent's public perspective. Without
   *  an AGENT value test only this agent's own profile is a candidate
   *  (there is no agent directory to list). */
  private async profileCandidates(pattern: string): Promise<Candidate[]> {
    const me = await this.me();
    const asked = /AGENT\s*=\s*"([^"]*)"/.exec(pattern)?.[1];
    const did = asked ?? me;
    let links: { data: Ad4mLink }[] | undefined;
    if (did === me) {
      links = (await this.ports.agent.me()).perspective?.links ?? [];
    } else if (this.ports.agent.byDID !== undefined) {
      const found = await this.ports.agent.byDID(did);
      if (found === null || found === undefined) return [];
      links = found.perspective?.links ?? [];
    } else {
      return [];
    }
    const kids: Tree[] = [t('AGENT', did)];
    for (const l of links) {
      kids.push(t('ENTRY', undefined,
        t('SOURCE', l.data.source), t(S.KEY, l.data.predicate ?? ''), t(S.VALUE, l.data.target)));
    }
    return [{ address: `profile:${did}`, seq: 0, tree: { symbol: 'PROFILE', children: kids, provenance: { author: did, time: '' } } }];
  }

  /** The handle a LOCAL or shared address names. */
  private async handleFor(addr: string): Promise<PerspectiveHandleLike | undefined> {
    const all = await this.ports.perspectives.all();
    return all.find(h => localOf(h.uuid) === addr || (h.sharedUrl !== undefined && h.sharedUrl === addr));
  }

  /** LANGUAGE names a link-language template when `linkLanguageFor`
   *  is wired (it applies the template); otherwise the link language
   *  itself. */
  private async publish(h: PerspectiveHandleLike, language: string | undefined): Promise<string> {
    const lang = this.ports.linkLanguageFor !== undefined
      ? await this.ports.linkLanguageFor(h.name ?? '', language)
      : language ?? this.linkLanguage;
    return this.ports.neighbourhoods.publishFromPerspective(h.uuid, lang, this.meta);
  }

  // ---- RESOLVE ----

  private async onResolve(signal: Tree): Promise<Tree> {
    const ex = this.ports.expressions;
    if (ex === undefined) return refusal('not-supported', 'RESOLVE', 'no expression service on this host');
    const getNode = child(signal, S.GET);
    const putNode = child(signal, S.PUT);
    try {
      if (getNode !== undefined && typeof getNode.value === 'string') {
        const e = await ex.get(getNode.value);
        if (e === null || e === undefined) return refusal('not-found', 'RESOLVE/GET', `no expression ${getNode.value}`);
        return { ...expressionTree(e.data), provenance: { author: e.author, time: e.timestamp } };
      }
      if (putNode !== undefined) {
        const kind = get(putNode, 'KIND');
        const value = child(putNode, S.VALUE);
        const payload = value?.children?.[0];
        if (typeof kind !== 'string') return refusal('invalid', 'RESOLVE/PUT/KIND', 'PUT needs a KIND language');
        if (payload === undefined) return refusal('invalid', 'RESOLVE/PUT/VALUE', 'PUT needs a VALUE');
        return receipt(await ex.create(expressionContent(payload), kind));
      }
    } catch (e) {
      return refusal(homeErrorKind(e), 'RESOLVE', (e as Error).message);
    }
    return refusal('invalid', 'RESOLVE', 'RESOLVE takes a GET or a PUT');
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
        if (child(first, 'LOCAL') !== undefined) {
          ids.push(localOf(handle.uuid));
          return undefined;
        }
        ids.push(await this.publish(handle, get(first, 'LANGUAGE') as string | undefined));
        return undefined;
      }
      case 'PUBLISH': {
        const addr = get(op, S.ADDRESS);
        if (typeof addr !== 'string') {
          return refusal('invalid', 'PUBLISH/ADDRESS', 'PUBLISH needs an ADDRESS');
        }
        const handle = await this.handleFor(addr);
        if (handle === undefined) {
          return refusal('not-found', 'PUBLISH/ADDRESS', `no scope ${addr} on this node`);
        }
        if (handle.sharedUrl !== undefined && handle.sharedUrl !== null) {
          return refusal('already-exists', 'PUBLISH/ADDRESS', `${addr} is already shared`);
        }
        const language = get(op, 'LANGUAGE');
        try {
          ids.push(await this.publish(handle, typeof language === 'string' ? language : undefined));
        } catch (e) {
          return refusal(homeErrorKind(e), 'PUBLISH', (e as Error).message);
        }
        return undefined;
      }
      case 'PROFILE': {
        if (this.ports.agent.mutatePublicPerspective === undefined && this.ports.agent.updatePublicPerspective === undefined) {
          return refusal('not-supported', 'EMIT/PROFILE', 'this client cannot write the public profile');
        }
        const links: Ad4mLink[] = [];
        for (const e of op.children ?? []) {
          if (e.symbol !== 'ENTRY') return refusal('invalid', `PROFILE/${e.symbol}`, 'PROFILE takes ENTRY children');
          const source = get(e, 'SOURCE'); const key = get(e, S.KEY); const value = get(e, S.VALUE);
          if (typeof source !== 'string' || typeof key !== 'string' || typeof value !== 'string') {
            return refusal('invalid', 'PROFILE/ENTRY', 'ENTRY needs SOURCE, KEY and VALUE strings');
          }
          links.push({ source, predicate: key, target: value });
        }
        if (this.ports.agent.mutatePublicPerspective !== undefined) {
          // The diff against what is published: kept links stay as they were signed.
          const key = (l: Ad4mLink) => JSON.stringify([l.source, l.predicate ?? '', l.target]);
          const current = (await this.ports.agent.me()).perspective?.links ?? [];
          const want = new Set(links.map(key));
          const have = new Set(current.map(l => key(l.data)));
          const removals = current.filter(l => !want.has(key(l.data)));
          const additions = links.filter(l => !have.has(key(l)));
          if (removals.length || additions.length) {
            await this.ports.agent.mutatePublicPerspective({ additions, removals });
          }
        } else {
          await this.ports.agent.updatePublicPerspective!({ links });
        }
        ids.push(`profile:${await this.me()}`);
        return undefined;
      }
      case 'JOIN': {
        const addr = get(op, S.ADDRESS);
        if (typeof addr !== 'string') {
          return refusal('invalid', 'JOIN/ADDRESS', 'JOIN needs an ADDRESS');
        }
        const joined = (await this.handleFor(addr)) !== undefined;
        if (joined) {
          return refusal('already-exists', 'JOIN/ADDRESS', `already a member of ${addr}`);
        }
        try {
          await this.ports.neighbourhoods.joinFromUrl(addr);
        } catch (e) {
          return refusal(homeErrorKind(e), 'JOIN/ADDRESS', (e as Error).message);
        }
        ids.push(addr);
        return undefined;
      }
      case 'LEAVE': {
        const addr = get(op, S.ADDRESS);
        if (typeof addr !== 'string') {
          return refusal('invalid', 'LEAVE/ADDRESS', 'LEAVE needs an ADDRESS');
        }
        const handle = await this.handleFor(addr);
        if (handle === undefined) {
          return refusal('not-found', 'LEAVE/ADDRESS', `not a member of ${addr}`);
        }
        try {
          await this.ports.perspectives.remove(handle.uuid);
        } catch (e) {
          return refusal(homeErrorKind(e), 'LEAVE/ADDRESS', (e as Error).message);
        }
        ids.push(addr);
        return undefined;
      }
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
        this.sem, live.pattern, undefined, await this.candidates(root, live.pattern),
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
      ...['ME', 'AGENT', 'SCOPE', 'ADDRESS', 'NAME', 'LOCAL', 'SHARED', 'STATE', 'MEMBER', 'PROFILE', 'ENTRY'].map(s => t('SYMBOL', s)));
    const dna = t(S.SOCIAL_DNA, undefined, symbolTable);
    return t('DESCRIPTION', undefined, dna, capabilitiesTree({ home: true }));
  }
}

/** Home-port error → REFUSAL kind. Deliberately separate from
 *  errors.ts `errorKind`: the home ports raise lookup kinds
 *  (`perspectiveNotFound`, `neighbourhoodNotFound`) and no flow kinds. */
function homeErrorKind(e: unknown): import('@ad4m-spec/core').RefusalKind {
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
