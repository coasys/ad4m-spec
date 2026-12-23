/**
 * scope.ts — `createAd4mScope`: a spec `Scope` whose signals are carried
 * out by an AD4M perspective through `Ad4mPerspectivePort`.
 *
 *   ASK      -> patternToModelQuery + `modelQuery` (+`subscribe` for LIVE,
 *               re-answers pushed through `onQueryUpdate`); a `/RUN(…)`
 *               pattern goes to the derived-run pipeline (`runMatches` —
 *               FlowInstance + FlowTransitionProposal rows + `flowStates`)
 *   EMIT     -> emitToOps + `registerShapes` (shape installs) +
 *               `addFlow` (flow installs) + `mutate` + the flow calls
 *               (`proposeFlowTransition`, `acceptFlowProposal`,
 *               `rejectFlowProposal`)
 *   DESCRIBE -> `shapes` + `sdnaFlows`/`getFlow` + a hand-written CAPABILITIES
 *   SIGNAL   -> `sendSignalU`/`sendBroadcastU` on the neighbourhood port;
 *               received payloads land on `on('signal:<tag>')` listeners
 *   RESOLVE  -> `expression.get`/`expression.create` on the expression
 *               port (the `mem` language only — others error through as
 *               `not-supported`)
 *   CANCEL   -> `disposeQuerySubscription`
 *
 * Single-agent rule (as the spec wants it): a signal naming an author
 * other than the scope's agent is refused `not-allowed` — the executor
 * can only sign as its own agent anyway. `as(agent)` exists only when
 * the caller wires `viewFor` (a second executor/perspective per agent);
 * without it MULTI_AGENT is not claimed.
 */

import {
  type Tree, type TreeValue, type Scope, t, child, get,
  S, SD, refusal, receipt, matchNode, answerHash, symbolName,
  readFlowDef, flowStateOf, initialFlowState,
} from '@ad4m-spec/core';
import {
  type SemTable, createBindingTable, ensureSymbol, installShapeSymbols,
  splitValueTests, parsePattern, patternToAst,
} from '@ad4m-spec/ceptr-binding';
import {
  type Ad4mPerspectivePort, type Ad4mNeighbourhoodPort, type Ad4mLink,
  type Ad4mExpressionPort, type QueryUpdate, type QueryLagged,
  type FlowOutputRef, type SHACLFlowLike, type Ad4mShapeAction,
  type FlowStateEntry,
} from './port.js';
import {
  ShapeCatalog, shapeJsonToShapeDef, localName, decodeLiteral, applyOrder, orderPropName,
  type ShapeEntry as ShapeEntryT,
} from './shapes.js';
import type { ShapeJson } from './port.js';
import {
  patternToModelQuery, type TranslatedQuery, type CapturePlan,
  type WhereClause,
} from './query.js';
import { emitToOps, type FlowOp } from './emit.js';
import { rowsToMatches } from './rows.js';
import { capabilitiesTree, type CapabilityOpts } from './capabilities.js';
import {
  flowDefToFlow, linksToFlowTree, operationToFlowTree, runRowToTree,
  transitionActionsToAd4m, literalUrl, SPEC_BY, SPEC_BY_ROLE,
  type FlowGuardMap, type ModelQueryJson, type ProposalRow,
} from './flowmap.js';
import { holdsRole, ROLE_GRANT_REVOKED_PREDICATE } from './roles.js';
import { askCandidates, type Candidate } from './candidates.js';

/** The hard-wired flow classes (executor SDNA, `FlowModels.ts`): the
 *  on-graph class names are `FlowInstance` / `FlowTransitionProposal`. */
const FLOW_INSTANCE_CLASS = 'FlowInstance';
const FLOW_PROPOSAL_CLASS = 'FlowTransitionProposal';

export interface Ad4mScopeOptions {
  perspective: Ad4mPerspectivePort;
  /** Agent id (DID) this scope signs for — `by:$self`, AUTHOR checks. */
  agent: string;
  /** URI namespace for class/predicate URIs minted by shapeDefToShapeJson. */
  namespace?: string;
  /** The scope's own address — SCOPE children are checked against it. */
  address?: string;
  /** Neighbourhood proxy for SIGNAL — absent when the perspective is
   *  not a neighbourhood (SIGNAL then refuses `not-supported`). */
  neighbourhood?: Ad4mNeighbourhoodPort;
  /** Expression client for RESOLVE — absent when the host wires none. */
  expressions?: Ad4mExpressionPort;
  /** Second-agent views: `as(agent)` returns a scope on the
   *  perspective+neighbourhood pair this returns (e.g. another executor
   *  connection). Absent → `as` returns a refusing scope and
   *  MULTI_AGENT is not claimed. */
  viewFor?: (agent: string) => {
    perspective: Ad4mPerspectivePort;
    neighbourhood?: Ad4mNeighbourhoodPort;
  };
}

interface LiveAsk {
  handle: string;
  subscriptionId: string;
  /** Further subscriptions feeding the same re-answer (a CAN ask's
   *  role-class watches): triggers only — the answer always comes from
   *  `reanswer`, their revisions track separately below. */
  extraSubs?: string[];
  /** The role classes `extraSubs` watch. */
  watchedRoles?: Set<string>;
  classNames: string[];
  queryJson: string;
  captures: CapturePlan[];
  /** Derived-answer re-evaluation (RUN asks) — the wire subscription
   *  only fires the re-answer; the answer comes from `reanswer`. */
  reanswer?: (live: LiveAsk) => Promise<Tree[]>;
  /** contentHash of the last answer sent for this ask. */
  lastHash: string;
  /** When set, frames a live push (CAN answers are CAN trees, not MATCHES). */
  frame?: (handle: string, kids: Tree[]) => Tree;
  /** Hydrated rows by id — the mirror `{ids, upsert}` diffs apply to
   *  (LiveQuery.applyUpdate keeps the same one). */
  mirror: Map<string, unknown>;
  /** Update handling serialised per ask — a stale answer must never
   *  land after a newer one. */
  busy: Promise<void>;
  /** The revision the wire carried last on the primary subscription; a
   *  gap forces a resync. Extra subs track theirs in `extraRevisions`. */
  revision: number;
  /** Per-subscription revision for `extraSubs`. */
  extraRevisions?: Map<string, number>;
}

/** `result.instances` → id-keyed mirror (LiveQuery keeps the same). */
function mirrorOf(result: unknown): Map<string, unknown> {
  const rows = (result as { instances?: Array<{ id?: string }> })?.instances ?? [];
  const m = new Map<string, unknown>();
  for (const r of rows) {
    if (typeof r?.id === 'string') m.set(r.id, r);
  }
  return m;
}

export function createAd4mScope(opts: Ad4mScopeOptions): Scope {
  return new Ad4mScope(opts);
}

class Ad4mScope implements Scope {
  private readonly perspective: Ad4mPerspectivePort;
  private readonly agent: string;
  private readonly namespace: string;
  private readonly address: string;
  private readonly neighbourhood?: Ad4mNeighbourhoodPort;
  private readonly expressions?: Ad4mExpressionPort;
  private readonly viewFor?: (agent: string) => {
    perspective: Ad4mPerspectivePort;
    neighbourhood?: Ad4mNeighbourhoodPort;
  };

  private sem: SemTable = createBindingTable();
  private catalog = new ShapeCatalog();
  private shapeJsons = new Map<string, ShapeJson>(); // symbol -> registered shape
  private shapesLoaded = false;
  private live = new Map<string, LiveAsk>();
  private liveBySub = new Map<string, LiveAsk>();
  /** Updates for a subscriptionId whose subscribe has not resolved yet
   *  — buffered, then drained in wire order at register time. */
  private updateBacklog = new Map<string, QueryUpdate[]>();
  private listeners = new Map<string, Set<(answer: Tree) => void>>();
  /** Pushes for a handle with no listener yet (HANDLE went out; `on`
   *  not attached — drained on first attach). */
  private pendingPushes = new Map<string, Tree[]>();
  private signalListeners = new Map<string, Set<(answer: Tree) => void>>();
  private signalHandler?: (payload: { author: string; timestamp: string; data: { links: Array<{ source: string; predicate: string | null; target: string }> } }) => void;
  private handleCounter = 0;
  private unlistenUpdates?: () => void;

  constructor(opts: Ad4mScopeOptions) {
    this.perspective = opts.perspective;
    this.agent = opts.agent;
    this.namespace = opts.namespace ?? 'spec://';
    this.address = opts.address ?? `perspective://${opts.perspective.uuid}`;
    this.neighbourhood = opts.neighbourhood;
    this.expressions = opts.expressions;
    this.viewFor = opts.viewFor;
  }

  /** Another agent's view on the same neighbourhood — `viewFor` hands
   *  back the perspective+neighbourhood that agent's connection exposes
   *  (a real executor signs as its own agent; a second agent is a
   *  second connection). Without `viewFor` the view is honest about
   *  not existing: a scope that refuses everything `not-allowed`. */
  as(agentId: string): Scope {
    if (this.viewFor === undefined) return refuseScope(agentId);
    const view = this.viewFor(agentId);
    return new Ad4mScope({
      perspective: view.perspective,
      agent: agentId,
      namespace: this.namespace,
      neighbourhood: view.neighbourhood,
      expressions: this.expressions,
      viewFor: this.viewFor,
    });
  }

  on(handle: string, listener: (answer: Tree) => void): () => void {
    if (handle.startsWith('signal:')) {
      const tag = handle.slice('signal:'.length);
      let set = this.signalListeners.get(tag);
      if (!set) {
        set = new Set();
        this.signalListeners.set(tag, set);
      }
      set.add(listener);
      this.ensureSignalHandler();
      return () => set!.delete(listener);
    }
    let set = this.listeners.get(handle);
    if (!set) {
      set = new Set();
      this.listeners.set(handle, set);
    }
    set.add(listener);
    const pending = this.pendingPushes.get(handle) ?? [];
    this.pendingPushes.delete(handle);
    for (const p of pending) listener(p);
    return () => set!.delete(listener);
  }

  async send(signal: Tree): Promise<Tree> {
    const author = signal.provenance?.author;
    if (author !== undefined && author !== this.agent) {
      return refusal('not-allowed', 'AUTHOR',
        `scope hosts only statements by ${this.agent}`);
    }
    try {
      switch (signal.symbol) {
        case S.ASK: return await this.onAsk(signal);
        case S.EMIT: return await this.onEmit(signal);
        case S.DESCRIBE: return await this.onDescribe(signal);
        case S.CANCEL: return await this.onCancel(signal);
        case S.SIGNAL: return await this.onSignal(signal);
        case S.RESOLVE: return await this.onResolve(signal);
        default:
          return refusal('invalid', 'SIGNAL', `unknown signal ${signal.symbol}`);
      }
    } catch (e) {
      return refusal('invalid', signal.symbol, errorMessage(e));
    }
  }

  private checkScope(tree: Tree): Tree | undefined {
    const scope = child(tree, S.SCOPE);
    if (scope !== undefined && scope.value !== this.address) {
      return refusal('invalid', 'SCOPE', `expected ${this.address}`);
    }
    return undefined;
  }

  /** Load registered shapes into the catalog once. */
  /** Load the perspective's shapes once. Concurrent callers wait for the
   *  same load: a flag set before the await let parallel ASKs parse
   *  against an empty symbol table ("Unknown symbol"). */
  private shapesLoading?: Promise<void>;
  private ensureShapes(): Promise<void> {
    if (this.shapesLoaded) return Promise.resolve();
    this.shapesLoading ??= (async () => {
      const regs = await this.perspective.shapes();
      for (const r of regs) {
        const json = r.shape.toJSON();
        const entry = this.catalog.addShape(json);
        if (entry !== undefined) {
          this.shapeJsons.set(entry.symbol, json);
          for (const s of [entry.symbol, ...entry.fields.keys()]) ensureSymbol(this.sem, s);
        }
      }
      this.shapesLoaded = true;
    })().finally(() => { this.shapesLoading = undefined; });
    return this.shapesLoading;
  }

  /** Required-triple count of a registered class — the executor's
   *  "most specific" measure (subject_classes_of.rs: flags with a fixed
   *  value + required non-getter properties). `undefined` when the
   *  shape JSON is not registered locally and the count cannot be
   *  reproduced. */
  private classSpecificity(name: string): number | undefined {
    const json = this.shapeJsons.get(symbolName(name));
    if (json === undefined) return undefined;
    let n = 0;
    for (const p of json.properties) {
      if (p.has_value !== undefined && (p.min_count ?? 0) >= 1) n++;
      else if ((p.min_count ?? 0) >= 1 && p.getter === undefined) n++;
    }
    return n;
  }

  /** `subjectClassesOf` is structural and not exclusive — the executor
   *  ranks by required-triple count and breaks ties by name; `classes[0]`
   *  is the class it would pick. The pick is ambiguous when the
   *  runner-up matches that count — alphabetical order is not a
   *  semantic preference — or when a top class's specificity cannot be
   *  reproduced locally. Refuse `invalid` rather than guess. */
  private pickClass(
    uri: string, classes: string[], what: string,
  ): { name?: string; refusal?: Tree } {
    const names = classes.map(localName);
    if (names.length <= 1) return { name: names[0] };
    const s0 = this.classSpecificity(names[0]);
    const s1 = this.classSpecificity(names[1]);
    if (s0 === undefined || s1 === undefined || s0 === s1) {
      return {
        refusal: refusal('invalid', what,
          `instance ${uri} conforms to several classes (${names.join(', ')}) and the most specific one is not decided`),
      };
    }
    return { name: names[0] };
  }

  // ---- ASK ----

  /** `/RUN(…)` needs the derived-tree path; everything else modelQueries. */
  private isRunPattern(pattern: string): boolean {
    try {
      const { pattern: stripped } = splitValueTests(pattern);
      const ast = patternToAst(this.sem, parsePattern(this.sem, stripped));
      if (ast.kind === 'descend') return this.astRootRun(ast.of);
      return this.astRootRun(ast);
    } catch {
      return false;
    }
  }
  private astRootRun(ast: ReturnType<typeof patternToAst>): boolean {
    return ast.kind === 'symbol' && ast.symbols.length === 1 && ast.symbols[0] === SD.RUN;
  }

  private async onAsk(signal: Tree): Promise<Tree> {
    for (const c of signal.children ?? []) {
      if (!([S.SCOPE, S.PATTERN, S.ENVELOPE, S.LIVE, 'CAN'] as string[]).includes(c.symbol)) {
        return refusal('not-supported', `ASK/${c.symbol}`);
      }
    }
    const badScope = this.checkScope(signal);
    if (badScope) return badScope;

    const canNode = child(signal, 'CAN');
    if (canNode !== undefined) {
      const id = get(canNode, S.INSTANCE);
      if (typeof id !== 'string') return refusal('invalid', 'CAN/INSTANCE', 'CAN needs an INSTANCE');
      return this.onCan(id, child(signal, S.LIVE) !== undefined);
    }

    const patternNode = child(signal, S.PATTERN);
    if (patternNode === undefined || typeof patternNode.value !== 'string') {
      return refusal('invalid', 'ASK/PATTERN', 'a string PATTERN is required');
    }
    const env = child(signal, S.ENVELOPE);
    const live = child(signal, S.LIVE) !== undefined;

    await this.ensureShapes();

    if (this.isRunPattern(patternNode.value)) {
      return this.onRunAsk(patternNode.value, env, live);
    }

    const tq = patternToModelQuery(this.sem, this.catalog, patternNode.value, env, { agent: this.agent });
    if (!tq.ok) return tq.refusal;
    const { classNames, query, captures } = tq.value;
    const queryJson = JSON.stringify(query);

    if (!live) {
      let result;
      try {
        result = await this.perspective.modelQuery(classNames, queryJson);
      } catch (e) {
        return this.portError('ASK', e);
      }
      return t(S.MATCHES, undefined, ...this.answerKids(result, captures, classNames));
    }

    // LIVE: `perspective.subscribe` answers with the first result itself.
    // The listener goes up BEFORE the subscribe call — an update landing
    // while subscribe is in flight goes to the backlog, never lost.
    this.listenUpdates();
    let sub;
    try {
      sub = await this.perspective.client.subscribe(
        this.perspective.uuid,
        { className: classNames.length === 1 ? classNames[0] : classNames, queryJson },
      );
    } catch (e) {
      return this.portError('ASK', e);
    }
    const kids = this.answerKids(sub.result, captures, classNames);
    const handle = `live-${++this.handleCounter}`;
    this.registerLive({
      handle, subscriptionId: sub.subscriptionId, classNames, queryJson, captures,
      mirror: mirrorOf(sub.result),
      busy: Promise.resolve(), revision: sub.revision ?? 0,
      lastHash: contentHash(kids),
    });
    return t(S.MATCHES, undefined, t(S.HANDLE, handle), ...kids);
  }

  /** `/RUN` ASK: derived run trees matched client-side. LIVE watches
   *  both flow classes — any run or proposal commit re-answers — plus
   *  one subscription per gated role class, so a grant or a tombstone
   *  flips MAY_ACCEPT like the CAN ask's role watches. */
  private async onRunAsk(pattern: string, env: Tree | undefined, live: boolean): Promise<Tree> {
    // A run that starts later can bring a role class nobody watches yet:
    // watch it, then judge again.
    const reanswer = async (ask: LiveAsk): Promise<Tree[]> => {
      const roles = new Set<string>();
      let r = await this.runMatches(pattern, env, roles);
      if (r.ok && await this.watchNewRoles(ask, roles)) r = await this.runMatches(pattern, env);
      if (!r.ok) throw new Error('run ask refused');
      return r.value;
    };
    const watched = new Set<string>();
    const first = await this.runMatches(pattern, env, live ? watched : undefined);
    if (!first.ok) return first.refusal;
    if (!live) return t(S.MATCHES, undefined, ...first.value);

    this.listenUpdates();
    let sub;
    try {
      sub = await this.perspective.client.subscribe(
        this.perspective.uuid,
        { className: [FLOW_INSTANCE_CLASS, FLOW_PROPOSAL_CLASS], queryJson: '{}' },
      );
    } catch (e) {
      return this.portError('ASK', e);
    }
    const extraSubs: string[] = [];
    const extraRevisions = new Map<string, number>();
    for (const cls of watched) {
      try {
        const s = await this.perspective.client.subscribe(this.perspective.uuid, {
          className: cls,
          queryJson: JSON.stringify({ links: [ROLE_GRANT_REVOKED_PREDICATE] }),
        });
        extraSubs.push(s.subscriptionId);
        extraRevisions.set(s.subscriptionId, s.revision ?? 0);
      } catch (e) {
        // Without this watch a revoked holder would keep a MAY_ACCEPT,
        // so the whole LIVE ask is refused (as the CAN ask does).
        for (const id of [sub.subscriptionId, ...extraSubs]) {
          await this.perspective.client
            .disposeQuerySubscription(this.perspective.uuid, id).catch(() => undefined);
        }
        return this.portError('ASK/RUN/LIVE', e);
      }
    }
    // Judged again: a grant or revocation that landed before the watches
    // were in place reaches no subscription.
    const now = await this.runMatches(pattern, env);
    if (!now.ok) {
      for (const id of [sub.subscriptionId, ...extraSubs]) {
        await this.perspective.client
          .disposeQuerySubscription(this.perspective.uuid, id).catch(() => undefined);
      }
      return now.refusal;
    }
    const handle = `live-${++this.handleCounter}`;
    this.registerLive({
      handle, subscriptionId: sub.subscriptionId,
      classNames: [FLOW_INSTANCE_CLASS, FLOW_PROPOSAL_CLASS], queryJson: '{}',
      captures: [], reanswer, extraSubs, extraRevisions, watchedRoles: watched,
      mirror: mirrorOf(sub.result),
      busy: Promise.resolve(), revision: sub.revision ?? 0,
      lastHash: contentHash(now.value),
    });
    return t(S.MATCHES, undefined, t(S.HANDLE, handle), ...now.value);
  }

  /** Derived RUN candidates → matched answer children. `watched`
   *  collects the gated role classes a LIVE ask must subscribe to. */
  private async runMatches(
    pattern: string, env: Tree | undefined, watched?: Set<string>,
  ): Promise<
    { ok: true; value: Tree[] } | { ok: false; refusal: Tree }
  > {
    const rc = await this.runCandidates(watched);
    if (!rc.ok) return { ok: false, refusal: rc.refusal };
    return askCandidates(this.sem, pattern, env, rc.candidates, { self: this.agent });
  }

  /** The derived RUN tree of every `FlowInstance` row: the state from
   *  `flowStates` (the executor's fold), proposals hydrated with their
   *  `acceptedBy` link rows. A state that cannot be read — `flowStates`
   *  fails, or the entry is missing and the flow's initial state is
   *  unreadable — is a REFUSAL `unavailable`, never `''`. */
  private async runCandidates(watched?: Set<string>): Promise<
    { ok: true; candidates: Candidate[] } | { ok: false; refusal: Tree }
  > {
    let runs, proposals;
    try {
      runs = await this.perspective.modelQuery(
        FLOW_INSTANCE_CLASS,
        JSON.stringify({ links: ['flowUri', 'subject'] }),
      );
    } catch {
      return { ok: true, candidates: [] }; // no flow classes → no runs
    }
    try {
      proposals = await this.perspective.modelQuery(
        FLOW_PROPOSAL_CLASS,
        JSON.stringify({
          links: ['flowInstance', 'fromState', 'toState', 'proposer', 'rationale', 'acceptedBy'],
        }),
      );
    } catch {
      proposals = { instances: [] };
    }

    const uriToName = new Map<string, string>();
    const uriToDef = new Map<string, import('@ad4m-spec/core').FlowDef>();
    for (const name of await this.perspective.sdnaFlows()) {
      try {
        const f = await this.perspective.getFlow(name);
        if (f !== null) {
          uriToName.set(f.flowUri, name);
          const def = flowDefOf(f);
          if (def !== undefined) uriToDef.set(f.flowUri, def);
        }
      } catch { /* a flow that reads back broken still leaves its runs */ }
    }
    const ids = runs.instances.map((r: { id: string }) => r.id);
    const states = new Map<string, FlowStateEntry>();
    try {
      for (const e of await this.perspective.flowStates(ids)) {
        states.set(e.instance, e);
      }
    } catch (e) {
      return {
        ok: false,
        refusal: refusal('unavailable', 'ASK', `run states cannot be read: ${errorMessage(e)}`),
      };
    }

    const byRun = new Map<string, ProposalRow[]>();
    for (const p of proposals.instances as ProposalRow[]) {
      const list = byRun.get(p.flowInstance) ?? [];
      list.push(p);
      byRun.set(p.flowInstance, list);
    }
    for (const list of byRun.values()) {
      list.sort((a, b) => (a.createdAt ?? '') < (b.createdAt ?? '') ? -1 : 1);
    }

    const rows = runs.instances as Array<{
      id: string; flowUri: string; subject: string; author?: string; createdAt?: string;
    }>;
    const out: Candidate[] = [];
    for (const [i, row] of rows.entries()) {
      const def = uriToDef.get(row.flowUri);
      // FlowStateEntry.currentState (PerspectiveProxy.ts L452): null =
      // "stands at the first state" — the flow's initial state — and a
      // missing entry = the engine has not derived this run, the same
      // reading. A run whose flow cannot be read back at all has no
      // decidable state — refuse rather than match on ''.
      const state = states.get(row.id)?.currentState
        ?? (def !== undefined ? initialFlowState(def) : undefined);
      if (state === undefined) {
        return {
          ok: false,
          refusal: refusal('unavailable', 'ASK',
            `run ${row.id}: no derived state and its flow cannot be read`),
        };
      }
      const record = { subject: row.subject, instance_uri: row.id };
      const open = await this.openTransitions(def, state, record);
      if (watched !== undefined) await this.watchableRoleClasses(def, record, watched);
      out.push({
        address: row.id,
        seq: i,
        tree: runRowToTree(
          row,
          uriToName.get(row.flowUri) ?? localName(row.flowUri).replace(/Flow$/, ''),
          state,
          byRun.get(row.id) ?? [],
          open,
        ),
      });
    }
    return { ok: true, candidates: out };
  }

  /** The OPEN_TRANSITION children of a run's derived tree — one per
   *  transition whose FROM_STATE is the current state (the same answer
   *  the executor's `flow_actions` tool gives). `MAY_ACCEPT` is set
   *  when this agent satisfies the target state's fromRole (no role:
   *  anyone may). */
  private async openTransitions(
    def: import('@ad4m-spec/core').FlowDef | undefined, current: string,
    record: { subject: string; instance_uri: string },
  ): Promise<Tree[]> {
    if (def === undefined) return [];
    const out: Tree[] = [];
    for (const tr of def.transitions) {
      if (tr.fromState !== current) continue;
      const tk: Tree[] = [
        t(SD.ACTION_NAME, tr.actionName),
        t(SD.TO_STATE, tr.toState),
        t(SD.MAY_PROPOSE),
      ];
      if (await this.mayAcceptRole(def, tr.toState, record)) tk.push(t(SD.MAY_ACCEPT));
      out.push(t(SD.OPEN_TRANSITION, undefined, ...tk));
    }
    return out;
  }

  /** From the state's consensusRule `fromRole` (a ModelQuery read back
   *  verbatim), judged by the same machinery as an operation's
   *  `BY(FROM_ROLE …)` (`holdsRole`, roles.ts): grant window open at
   *  call time, tombstones honoured, an unreadable/unanswerable role
   *  holds nobody — it is denied, never treated as "anyone". No rule
   *  or no role → open to all. */
  private async mayAcceptRole(
    def: import('@ad4m-spec/core').FlowDef, toState: string,
    record: { subject: string; instance_uri: string },
  ): Promise<boolean> {
    const rule = def.states.find(s => s.name === toState)?.consensus?.fromRole;
    if (rule === undefined) return true;
    let mq: ModelQueryJson;
    try {
      mq = JSON.parse(rule) as ModelQueryJson;
    } catch {
      return false; // a role this layer can't read gates everyone
    }
    const v = await holdsRole(this.perspective, mq, this.agent, record);
    return v.ok && v.held;
  }

  /** The role classes a LIVE `/RUN` ask must watch: every state's
   *  `fromRole` whose query this store can answer for this record —
   *  an unreadable class is not watched because it can never hold
   *  anybody (the CAN ask's rule). */
  private async watchableRoleClasses(
    def: import('@ad4m-spec/core').FlowDef | undefined,
    record: { subject: string; instance_uri: string }, out: Set<string>,
  ): Promise<void> {
    if (def === undefined) return;
    for (const st of def.states) {
      const rule = st.consensus?.fromRole;
      if (rule === undefined) continue;
      let mq: ModelQueryJson;
      try {
        mq = JSON.parse(rule) as ModelQueryJson;
      } catch {
        continue;
      }
      if (mq === null || typeof mq !== 'object' || typeof mq.className !== 'string') continue;
      const v = await holdsRole(this.perspective, mq, this.agent, record);
      if (v.ok) out.add(mq.className);
    }
  }

  private answerKids(result: unknown, captures: CapturePlan[], classNames: string[]): Tree[] {
    const r = result as { instances?: any[]; totalCount?: number };
    const kids: Tree[] = [];
    if (r?.totalCount !== undefined) kids.push(t(S.TOTAL, r.totalCount));
    const fallback = this.catalog.resolve(classNames[0]);
    for (const inst of r?.instances ?? []) this.orderInstance(inst, fallback);
    kids.push(...rowsToMatches(
      r?.instances ?? [], captures, this.catalog.specNameOf(classNames[0]),
      s => this.catalog.specNameOf(s),
    ));
    return kids;
  }

  /** ORDERED relations: put the hydrated members and their `__links`
   *  rows in the order the relation's order statement holds. In place
   *  (a row is re-ordered as often as it is answered; the sort is
   *  stable and idempotent). */
  private orderInstance(inst: any, fallback: ShapeEntryT | undefined): void {
    if (inst === null || typeof inst !== 'object') return;
    const shape = typeof inst.__subjectClass === 'string'
      ? this.catalog.resolve(inst.__subjectClass) ?? fallback : fallback;
    if (shape === undefined) return;
    for (const meta of shape.fields.values()) {
      if (meta.ordered !== true) continue;
      const order = inst[orderPropName(meta.name)];
      if (order === undefined) continue;
      if (Array.isArray(inst[meta.name])) inst[meta.name] = applyOrder(inst[meta.name], order);
      const rows = inst.__links?.[meta.name];
      if (Array.isArray(rows)) {
        inst.__links[meta.name] = applyOrder(rows, order,
          (row: any) => String(decodeLiteral(row?.data?.target ?? '')));
      }
    }
  }

  /** `ReadOrder` for emitToOps: an ORDERED relation's members, stored order. */
  private readonly readOrder = async (id: string, wireClass: string, relation: string): Promise<string[]> => {
    let res: any;
    try {
      res = await this.perspective.modelQuery(wireClass, JSON.stringify({ where: { id } }));
    } catch { return []; }
    const inst = res?.instances?.[0];
    if (inst === undefined) return [];
    this.orderInstance(inst, this.catalog.resolve(wireClass));
    const v = inst[relation];
    return (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map(String);
  };

  // ---- live updates ----
  //
  // Mirrored after LiveQuery (core/src/perspectives/LiveQuery.ts): the
  // listener is installed before `subscribe` so an update mid-flight is
  // buffered, never lost; updates apply strictly in order — per ask, one
  // serialised chain, never whichever async answer finished last; and
  // the answer comes from the update's own payload — `{result}`
  // replaces the mirror, `{ids, upsert}` merges into it, anything else
  // resyncs.

  private listenUpdates(): void {
    if (this.unlistenUpdates !== undefined) return;
    this.unlistenUpdates = this.perspective.client.onQueryUpdate(
      (update: QueryUpdate | QueryLagged) => { this.onUpdate(update); },
    );
  }

  private registerLive(live: LiveAsk): void {
    this.live.set(live.handle, live);
    const subs = [live.subscriptionId, ...(live.extraSubs ?? [])];
    for (const s of subs) {
      this.liveBySub.set(s, live);
      const backlog = this.updateBacklog.get(s) ?? [];
      this.updateBacklog.delete(s);
      for (const up of backlog) this.enqueue(live, () => this.applyUpdate(live, up));
    }
  }

  /** Subscribes `live` to role classes it does not watch yet. True when it added one. */
  private async watchNewRoles(live: LiveAsk, classes: Iterable<string>): Promise<boolean> {
    const watched = live.watchedRoles ??= new Set();
    let added = false;
    for (const className of classes) {
      if (watched.has(className) || !this.live.has(live.handle)) continue;
      const s = await this.perspective.client.subscribe(this.perspective.uuid, {
        className, queryJson: JSON.stringify({ links: [ROLE_GRANT_REVOKED_PREDICATE] }),
      });
      if (!this.live.has(live.handle)) { // cancelled meanwhile
        await this.perspective.client
          .disposeQuerySubscription(this.perspective.uuid, s.subscriptionId).catch(() => undefined);
        return added;
      }
      watched.add(className);
      (live.extraSubs ??= []).push(s.subscriptionId);
      (live.extraRevisions ??= new Map()).set(s.subscriptionId, s.revision ?? 0);
      this.liveBySub.set(s.subscriptionId, live);
      this.updateBacklog.delete(s.subscriptionId); // the caller judges again now
      added = true;
    }
    return added;
  }

  /** Per-ask update queue: pushes are ordered by the wire. */
  private enqueue(live: LiveAsk, work: () => Promise<void>): void {
    live.busy = live.busy.then(work)
      .catch(() => { /* a refused resync/re-answer pushes nothing */ });
  }

  private onUpdate(update: QueryUpdate | QueryLagged): void {
    if ('lagged' in update && update.lagged === true) {
      // the socket dropped updates: resync every live ask's every sub
      for (const live of this.live.values()) {
        for (const subId of [live.subscriptionId, ...(live.extraSubs ?? [])]) {
          this.enqueue(live, () => this.resync(live, subId));
        }
      }
      return;
    }
    const up = update as QueryUpdate;
    const live = this.liveBySub.get(up.subscriptionId);
    if (live === undefined) {
      const q = this.updateBacklog.get(up.subscriptionId) ?? [];
      q.push(up);
      this.updateBacklog.set(up.subscriptionId, q);
      return;
    }
    this.enqueue(live, () => this.applyUpdate(live, up));
  }

  private async applyUpdate(live: LiveAsk, up: QueryUpdate): Promise<void> {
    // a revision must advance by one — a gap means a missed update;
    // extra subs keep their own counter (each wire revises separately)
    const onPrimary = up.subscriptionId === live.subscriptionId;
    const lastRev = onPrimary ? live.revision : live.extraRevisions?.get(up.subscriptionId) ?? 0;
    if (up.revision !== undefined && up.revision !== lastRev + 1) {
      await this.resync(live, up.subscriptionId);
      return;
    }
    if (up.revision !== undefined) {
      if (onPrimary) live.revision = up.revision;
      else live.extraRevisions?.set(up.subscriptionId, up.revision);
    }
    if (live.reanswer !== undefined) {
      this.pushKids(live, await live.reanswer(live));
      return;
    }
    if (up.result !== undefined) {
      live.mirror = mirrorOf(up.result);
      this.maybePush(live, up.result);
      return;
    }
    if (up.ids !== undefined) {
      for (const row of (up.upsert ?? []) as Array<{ id?: string }>) {
        if (typeof row?.id === 'string') live.mirror.set(row.id, row);
      }
      // an id the mirror cannot answer is a missed update — resync
      // (LiveQuery.applyUpdate throws on it and the caller resyncs)
      if (!up.ids.every(id => live.mirror.has(id))) {
        await this.resync(live, up.subscriptionId);
        return;
      }
      this.maybePush(live, {
        instances: up.ids.map(id => live.mirror.get(id)),
        ...(up.totalCount !== undefined ? { totalCount: up.totalCount } : {}),
      });
      return;
    }
    // {added, removed} multiset — the non-model diff form; resync
    await this.resync(live, up.subscriptionId);
  }

  private async resync(live: LiveAsk, subId: string): Promise<void> {
    const r = await this.perspective.client.resyncSubscription(
      this.perspective.uuid, subId);
    if (r.revision !== undefined) {
      if (subId === live.subscriptionId) live.revision = r.revision;
      else live.extraRevisions?.set(subId, r.revision);
    }
    if (live.reanswer !== undefined) {
      this.pushKids(live, await live.reanswer(live));
    } else {
      live.mirror = mirrorOf(r.result);
      this.maybePush(live, r.result);
    }
  }

  private maybePush(live: LiveAsk, result: unknown): void {
    this.pushKids(live, this.answerKids(result, live.captures, live.classNames));
  }

  private pushKids(live: LiveAsk, kids: Tree[]): void {
    const h = contentHash(kids);
    if (h === live.lastHash) return;
    live.lastHash = h;
    const pushed = live.frame !== undefined
      ? live.frame(live.handle, kids)
      : t(S.MATCHES, undefined, t(S.HANDLE, live.handle), ...kids);
    const ls = this.listeners.get(live.handle);
    if (ls === undefined || ls.size === 0) {
      // the handle was handed back but nobody listens yet — a push now
      // would be lost (the update may land while send is still
      // resolving); queue it for the first listener
      const q = this.pendingPushes.get(live.handle) ?? [];
      q.push(pushed);
      this.pendingPushes.set(live.handle, q);
      return;
    }
    for (const l of ls) l(pushed);
  }

  /** Re-run a live ask's query (EXPECT with HANDLE uses the same path as
   *  a pushed answer would carry). */
  private async runLive(live: LiveAsk): Promise<Tree[]> {
    if (live.reanswer !== undefined) return live.reanswer(live);
    const result = await this.perspective.modelQuery(live.classNames, live.queryJson);
    live.mirror = mirrorOf(result);
    return this.answerKids(result, live.captures, live.classNames);
  }

  // ---- EMIT ----

  private async onEmit(signal: Tree): Promise<Tree> {
    const badScope = this.checkScope(signal);
    if (badScope) return badScope;

    const opTrees: Tree[] = [];
    const expects: Tree[] = [];
    const peel = (nodes: Tree[]): void => {
      for (const c of nodes) {
        if (c.symbol === S.SCOPE) continue;
        if (c.symbol === S.EXPECT) { expects.push(c); continue; }
        if (c.symbol === S.BATCH) { peel(c.children ?? []); continue; }
        opTrees.push(c);
      }
    };
    peel(signal.children ?? []);

    await this.ensureShapes();

    // EXPECTs pin earlier answers before anything is written
    for (const e of expects) {
      const r = await this.checkExpect(e);
      if (r) return r;
    }

    const resolveClass = async (uri: string) => {
      let classes: string[] = [];
      try {
        classes = (await this.perspective.subjectClassesOf([uri]))[uri] ?? [];
      } catch (e) {
        return { ok: false as const, refusal: this.portError('EMIT/INSTANCE', e) };
      }
      if (classes.length === 0) return { ok: true as const, value: undefined };
      const pick = this.pickClass(uri, classes, 'EMIT/INSTANCE');
      if (pick.refusal !== undefined) return { ok: false as const, refusal: pick.refusal };
      return { ok: true as const, value: pick.name };
    };
    const plan = await emitToOps(opTrees, this.catalog, resolveClass, this.namespace, this.readOrder);
    if (!plan.ok) return plan.refusal;

    // installs first — they do NOT ride the mutate's atomicity (GAPS.md)
    if (plan.value.installs.length > 0) {
      try {
        await this.perspective.registerShapes(
          plan.value.installs.map(i => ({ toJSON: () => i.shape })),
        );
      } catch (e) {
        return this.portError('EMIT/CREATE/SHAPE', e);
      }
      for (const i of plan.value.installs) {
        this.catalog.addDef(i.def);
        this.shapeJsons.set(symbolName(get(i.def, SD.NAME) as string), i.shape);
        installShapeSymbols(this.sem, i.def);
      }
    }
    // flow installs ride the same phase — `addFlow` is its own write
    const flowIds = new Array<string | undefined>(plan.value.flowOps.length);
    for (let i = 0; i < plan.value.flowOps.length; i++) {
      const op = plan.value.flowOps[i];
      if (op.kind === 'install-flow') {
        const r = await this.installFlow(op.def);
        if (r) return r;
      } else if (op.kind === 'install-operation') {
        const built = operationToFlowTree(op.def);
        if ('error' in built) return refusal('invalid', built.error.what, built.error.message);
        // `BY(FROM_ROLE "<pattern>")` → the role's ModelQuery JSON,
        // stored as `ad4m://specByRole` and judged per CAN/INVOKE call.
        const roleTargets: string[] = [];
        for (const pattern of built.rolePatterns) {
          const mq = this.patternToFlowQuery(pattern, 'role');
          if (!mq.ok) return mq.refusal;
          roleTargets.push(literalUrl(JSON.stringify(mq.value)));
        }
        const r = await this.installFlow(built.tree, built.by, roleTargets);
        if (r) return r;
      }
    }

    let mutIds: string[] = [];
    if (plan.value.ops.length > 0) {
      let result;
      try {
        result = await mutateRetrying(() => this.perspective.mutate(plan.value.ops));
      } catch (e) {
        return this.portError('EMIT', e);
      }
      mutIds = result.ids;
    }

    // the remaining flow ops, in EMIT order
    for (let i = 0; i < plan.value.flowOps.length; i++) {
      const op = plan.value.flowOps[i];
      if (op.kind === 'install-flow') continue;
      const r = await this.flowOp(op);
      if (r.refusal) return r.refusal;
      flowIds[i] = r.id;
    }

    const ids: string[] = [];
    for (const slot of plan.value.receipt) {
      const id = slot.src === 'mut' ? mutIds[slot.i] : flowIds[slot.i];
      if (id !== undefined) ids.push(id);
    }
    return receipt(...ids);
  }

  // ---- EMIT flow ops ----

  /** `CREATE ( FLOW … )` → `readFlowDef` + `addFlow` (SHACLFlow links,
   *  REQUIRES/FROM_ROLE patterns translated to `ModelQuery` guards).
   *  `by`/`roleTargets` are an OPERATION's invoker rules, stored as
   *  `ad4m://specBy` / `ad4m://specByRole` links on the flow URI. */
  private async installFlow(
    defTree: Tree, by?: string[], roleTargets?: string[],
  ): Promise<Tree | undefined> {
    const r = readFlowDef(defTree);
    if ('error' in r) return refusal('invalid', r.error.what, r.error.message);
    const def = r.def;
    if (def.states.length === 0) {
      return refusal('invalid', 'FLOW', `flow '${def.name}' declares no states`);
    }
    let names: string[] = [];
    try {
      names = await this.perspective.sdnaFlows();
    } catch (e) {
      return this.portError('EMIT/CREATE/FLOW', e);
    }
    if (names.includes(def.name)) {
      return refusal('already-exists', 'CREATE/FLOW', `flow '${def.name}' already installed`);
    }
    const guards: FlowGuardMap = { requires: new Map(), roles: new Map() };
    for (const st of def.states) {
      if (st.requires !== undefined) {
        const mq = this.patternToFlowQuery(st.requires, 'requires');
        if (!mq.ok) return mq.refusal;
        guards.requires!.set(st.name, [mq.value]);
      }
      if (st.consensus?.fromRole !== undefined) {
        const mq = this.patternToFlowQuery(st.consensus.fromRole, 'role');
        if (!mq.ok) return mq.refusal;
        guards.roles!.set(st.name, mq.value);
      }
    }
    // ACTIONS trees → AD4MAction[]: only UPDATE(INSTANCE "this") maps
    // (setSingleTarget/addLink/removeLink); the rest refuses at install.
    // Nothing runs them — the executor's FlowTransition.actions is a
    // stored field, so the adapter does not claim EXECUTED_ACTIONS.
    const actionSets: (Ad4mShapeAction[] | undefined)[] = [];
    const fieldName = (sym: string): string | undefined => {
      for (const typeName of def.inputTypes) {
        const meta = this.catalog.get(symbolName(typeName))?.fields.get(sym);
        if (meta !== undefined) return meta.name;
      }
      for (const e of this.catalog.shapes.values()) {
        const meta = e.fields.get(sym);
        if (meta !== undefined) return meta.name;
      }
      return undefined;
    };
    for (const tr of def.transitions) {
      const mapped = transitionActionsToAd4m(
        tr.actions ?? [], this.namespace, fieldName);
      if (!mapped.ok) {
        return refusal('invalid', mapped.error.what, mapped.error.message);
      }
      actionSets.push(mapped.actions.length > 0 ? mapped.actions : undefined);
    }
    try {
      const built = flowDefToFlow(def, this.namespace, guards, actionSets);
      const extra = [
        ...(by ?? []).map(b => ({ source: built.flowUri, predicate: SPEC_BY, target: literalUrl(b) })),
        ...(roleTargets ?? []).map(target => ({ source: built.flowUri, predicate: SPEC_BY_ROLE, target })),
      ];
      const flow = extra.length === 0 ? built : {
        flowUri: built.flowUri,
        toLinks: () => [...built.toLinks(), ...extra],
      };
      await this.perspective.addFlow(def.name, flow);
    } catch (e) {
      return this.portError('EMIT/CREATE/FLOW', e);
    }
    return undefined;
  }

  /**
   * A spec REQUIRES/FROM_ROLE pattern → the executor's `ModelQuery`.
   * REQUIRES patterns bind to the run's instance: `where.id =
   * "$flow.base"` — the executor substitutes the token against the
   * instance. FROM_ROLE needs exactly one captured field — the
   * `didProperty` the engine reads the member DID from.
   */
  private patternToFlowQuery(
    pattern: string, kind: 'requires' | 'role',
  ): { ok: true; value: ModelQueryJson } | { ok: false; refusal: Tree } {
    const what = kind === 'requires' ? 'CREATE/FLOW/REQUIRES' : 'CREATE/FLOW/FROM_ROLE';
    const tq = patternToModelQuery(this.sem, this.catalog, pattern, undefined, { agent: this.agent });
    if (!tq.ok) {
      return { ok: false, refusal: refusal('not-supported', what, stripPrefix(tq.refusal)) };
    }
    if (tq.value.classNames.length !== 1) {
      return {
        ok: false,
        refusal: refusal('not-supported', what, 'a multi-class pattern has no ModelQuery form'),
      };
    }
    // role: exactly one captured field names the DID carrier — the
    // executor reads `didProperty` off the hydrated row; the capture's
    // own presence condition is not a where constraint (and has no
    // PropertyCondition form). Drop exactly the bare-presence ops the
    // capture emitted; a real test on the field (`<d:DID="x">`) stays.
    const roleWhere: WhereClause = { ...(tq.value.query.where ?? {}) };
    if (kind === 'role') {
      const caps = tq.value.captures.filter(c => c.kind === 'fields' && c.props.length === 1);
      if (caps.length === 1) {
        const cond = roleWhere[caps[0].props[0]];
        if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
          const keys = Object.keys(cond);
          if (keys.length === 1
            && ((cond as { contains?: string }).contains === ''
              || ((cond as { some?: object }).some !== undefined
                && Object.keys((cond as { some: object }).some).length === 0))) {
            delete roleWhere[caps[0].props[0]];
          }
        }
      }
    }
    const where = conditionsToModelQuery(roleWhere);
    if (where === null) {
      return {
        ok: false,
        refusal: refusal('not-supported', what, 'the pattern conditions have no ModelQuery form'),
      };
    }
    const mq: ModelQueryJson = { className: tq.value.classNames[0] };
    if (kind === 'requires') {
      mq.where = { ...where, id: '$flow.base' };
      return { ok: true, value: mq };
    }
    const caps = tq.value.captures.filter(c => c.kind === 'fields' && c.props.length === 1);
    if (caps.length !== 1 || tq.value.captures.length !== 1) {
      return {
        ok: false,
        refusal: refusal('not-supported', what,
          'a FROM_ROLE pattern needs exactly one <name:FIELD> capture'),
      };
    }
    mq.didProperty = caps[0].props[0];
    if (Object.keys(where).length > 0) mq.where = where;
    return { ok: true, value: mq };
  }

  /** `CREATE ( RUN ( FLOW "n", INSTANCE <addr> ) )` → a `FlowInstance`
   *  instance — `FlowInstance.start`: an existing run on the same
   *  (flow, instance) answers with its own URI, no second mint. */
  private async createRun(flowName: string, instance: string): Promise<{ id?: string; refusal?: Tree }> {
    let flow: SHACLFlowLike | null;
    try {
      flow = await this.perspective.getFlow(flowName);
    } catch (e) {
      return { refusal: this.portError('CREATE/RUN/FLOW', e) };
    }
    if (flow === null) {
      return { refusal: refusal('not-found', 'CREATE/RUN/FLOW', `unknown flow '${flowName}'`) };
    }
    let classes: string[] = [];
    try {
      classes = (await this.perspective.subjectClassesOf([instance]))[instance] ?? [];
    } catch (e) {
      return { refusal: this.portError('CREATE/RUN/INSTANCE', e) };
    }
    if (classes.length === 0) {
      return { refusal: refusal('not-found', 'CREATE/RUN/INSTANCE', `no instance ${instance}`) };
    }
    const pick = this.pickClass(instance, classes, 'CREATE/RUN/INSTANCE');
    if (pick.refusal !== undefined) return { refusal: pick.refusal };
    const inputTypes = flowInputTypes(flow);
    if (inputTypes.length > 0 && !inputTypes.includes('any')
        && !inputTypes.includes(pick.name!)) {
      return {
        refusal: refusal('invalid', 'CREATE/RUN',
          `instance of '${pick.name}' is not an input type of '${flowName}'`),
      };
    }
    let existing;
    try {
      existing = await this.perspective.modelQuery(
        FLOW_INSTANCE_CLASS,
        JSON.stringify({ where: { flowUri: flow.flowUri, subject: instance } }),
      );
    } catch { existing = { instances: [] }; }
    if (existing.instances.length > 0) return { id: existing.instances[0].id };
    let result;
    try {
      result = await this.perspective.mutate([{
        op: 'create', class: FLOW_INSTANCE_CLASS,
        values: { flowUri: flow.flowUri, subject: instance },
      }]);
    } catch (e) {
      return { refusal: this.portError('CREATE/RUN', e) };
    }
    return { id: result.ids[0] };
  }

  /** The non-install flow ops, in EMIT order. */
  private async flowOp(op: FlowOp): Promise<{ id?: string; refusal?: Tree }> {
    switch (op.kind) {
      case 'install-operation':
      case 'install-flow':
        return {};
      case 'invoke':
        return this.invokeOperation(op.name, op.instance);
      case 'create-run':
        return this.createRun(op.flowName, op.instance);
      case 'propose':
        return this.flowPropose(op);
      case 'accept':
      case 'reject': {
        const call = op.kind === 'accept'
          ? () => this.perspective.acceptFlowProposal(op.proposal)
          : () => this.perspective.rejectFlowProposal(op.proposal);
        try {
          await call();
        } catch (e) {
          // `no-proposal`/`no-instance` pin the missing node (`.../PROPOSAL`);
          // the move refusals (`not-your-proposal` …) name the op itself
          const k = (e as { data?: { kind?: string } })?.data?.kind;
          const what = k === 'no-proposal' || k === 'no-instance'
            ? `EMIT/${op.kind.toUpperCase()}/PROPOSAL` : `EMIT/${op.kind.toUpperCase()}`;
          return { refusal: refusal(errorKind(e), what, errorMessage(e)) };
        }
        return { id: op.proposal };
      }
    }
    return {};
  }

  /** One-step flows installed from `CREATE OPERATION` (they carry
   *  `ad4m://specBy` and/or `ad4m://specByRole` on the flow URI). */
  private async operationViews(): Promise<Array<{
    opName: string; shape: string; flowUri: string; by: string[];
    roles: { name: string; mq?: ModelQueryJson; error?: string }[];
    requires?: ModelQueryJson; actions: Ad4mShapeAction[];
  }>> {
    const names = await this.perspective.sdnaFlows();
    const out = [];
    for (const name of names) {
      const flow = await this.perspective.getFlow(name);
      if (flow === null) continue;
      const links = flow.toLinks();
      let byLinks = links.filter(l => l.source === flow.flowUri && l.predicate === SPEC_BY);
      // A real executor rebuilds `toLinks()` from its parsed flow and drops links it does not
      // model (the fake kept them): read `specBy`/`specByRole` from the perspective itself.
      // `PerspectiveProxy.get(LinkQuery)`, outside the port's structural subset on purpose.
      const raw = this.perspective as unknown as { get?: (q: object) => Promise<Array<{ data: { source: string; predicate?: string; target: string } }>> };
      if (byLinks.length === 0 && typeof raw.get === 'function') {
        byLinks = (await raw.get({ source: flow.flowUri, predicate: SPEC_BY }))
          .map(l => ({ source: l.data.source, predicate: l.data.predicate ?? '', target: l.data.target }));
      }
      let roleLinks = links.filter(l => l.source === flow.flowUri && l.predicate === SPEC_BY_ROLE);
      if (roleLinks.length === 0 && typeof raw.get === 'function') {
        roleLinks = (await raw.get({ source: flow.flowUri, predicate: SPEC_BY_ROLE }))
          .map(l => ({ source: l.data.source, predicate: l.data.predicate ?? '', target: l.data.target }));
      }
      const by = byLinks
        .map(l => decodeLiteral(l.target))
        .filter((v): v is string => typeof v === 'string');
      // A stored role clause is the role's ModelQuery JSON. One that
      // does not read back keeps its name and an error — a CAN judges
      // it "not held", it never degrades to "anyone".
      const roles = roleLinks.map(l => {
        const s = decodeLiteral(l.target);
        if (typeof s !== 'string') {
          return { name: '<unreadable>', error: 'the stored role clause is not a string' };
        }
        try {
          const mq = JSON.parse(s) as ModelQueryJson;
          return { name: typeof mq?.className === 'string' ? mq.className : s.slice(0, 60), mq };
        } catch {
          return { name: s.slice(0, 60), error: 'the stored role clause is not a role query' };
        }
      });
      if (by.length === 0 && roles.length === 0) continue;
      const tree = linksToFlowTree(flow.flowUri, links);
      const read = readFlowDef(tree);
      if ('error' in read) continue;
      const open = read.def.states.find(s => s.name === 'open');
      let requires: ModelQueryJson | undefined;
      if (typeof open?.requires === 'string') {
        try {
          const parsed = JSON.parse(open.requires) as ModelQueryJson | ModelQueryJson[];
          requires = Array.isArray(parsed) ? parsed[0] : parsed;
        } catch { requires = undefined; }
      }
      const tr = (tree.children ?? []).find(c => c.symbol === SD.TRANSITION);
      const actsRaw = tr !== undefined ? get(tr, SD.ACTIONS) : undefined;
      let actions: Ad4mShapeAction[] = [];
      if (typeof actsRaw === 'string') {
        try { actions = JSON.parse(actsRaw) as Ad4mShapeAction[]; } catch { actions = []; }
      }
      const opName = read.def.transitions[0]?.actionName ?? name;
      out.push({
        opName, shape: read.def.inputTypes[0] ?? '', flowUri: flow.flowUri,
        by, roles, requires, actions,
      });
    }
    return out;
  }

  /** REQUIRES ModelQuery with `$flow.base` bound to this instance. */
  private async guardHolds(mq: ModelQueryJson | undefined, id: string): Promise<boolean> {
    if (mq === undefined) return true;
    const where = { ...(mq.where ?? {}) };
    if (where.id === '$flow.base') where.id = id;
    const res = await this.perspective.modelQuery(mq.className, JSON.stringify({ where }));
    return (res.instances ?? []).some((i: { id?: string }) => i.id === id);
  }

  private async canKids(id: string): Promise<{
    refusal?: Tree; kids?: Tree[]; className?: string; roleClasses?: string[];
  }> {
    let classes: string[] = [];
    try {
      classes = (await this.perspective.subjectClassesOf([id]))[id] ?? [];
    } catch (e) {
      return { refusal: this.portError('CAN/INSTANCE', e) };
    }
    if (classes.length === 0) return { refusal: refusal('not-found', 'CAN/INSTANCE', 'unknown instance') };
    const pick = this.pickClass(id, classes, 'CAN/INSTANCE');
    if (pick.refusal !== undefined) return { refusal: pick.refusal };
    const shape = pick.name!;
    let author = '';
    try {
      const row = await this.perspective.modelQuery(shape, JSON.stringify({ where: { id } }));
      const inst = row.instances?.[0] as { author?: string } | undefined;
      author = inst?.author ?? '';
    } catch (e) {
      return { refusal: this.portError('CAN/INSTANCE', e) };
    }
    const kids: Tree[] = [t(S.INSTANCE, id)];
    let ops;
    try { ops = await this.operationViews(); }
    catch (e) { return { refusal: this.portError('CAN', e) }; }
    const roleClasses = new Set<string>();
    for (const op of ops.filter(o => o.shape === shape).sort((a, b) => a.opName < b.opName ? -1 : 1)) {
      // Each `BY(FROM_ROLE …)` is judged at call time, the executor's
      // way (roles.ts): a held grant admits, an unreadable/unanswerable
      // role holds nobody — it is refused, never treated as "anyone".
      const parties = [...op.by];
      let roleHeld = false;
      for (const r of op.roles) {
        let detail = r.error;
        if (r.mq !== undefined) {
          const v = await holdsRole(this.perspective, r.mq, this.agent,
            { subject: id, instance_uri: op.flowUri });
          if (!v.ok) detail = v.detail;
          else {
            roleClasses.add(r.name);
            if (v.held) { roleHeld = true; continue; }
          }
        }
        parties.push(`role ${r.name}${detail !== undefined ? ` (${detail})` : ''}`);
      }
      let why: string | undefined;
      if (!op.by.includes('anyone') && !(op.by.includes('author') && author === this.agent)
          && !op.by.includes(this.agent) && !roleHeld) {
        why = `not-allowed: '${op.opName}' is for ${parties.join(', ')}`;
      } else if (!(await this.guardHolds(op.requires, id))) {
        why = 'guard-unmet';
      }
      kids.push(why === undefined
        ? t('ALLOWED', undefined, t(SD.NAME, op.opName), t(SD.ACTION, undefined,
          t('INVOKE', undefined, t(SD.NAME, op.opName), t(S.INSTANCE, id))))
        : t('DENIED', undefined, t(SD.NAME, op.opName), t('WHY', why)));
    }
    return { kids, className: shape, roleClasses: [...roleClasses] };
  }

  /** `ASK( CAN( INSTANCE ) )` — open transitions of operation flows, plus the guard and BY. */
  private async onCan(id: string, live: boolean): Promise<Tree> {
    const first = await this.canKids(id);
    if (first.refusal) return first.refusal;
    if (!live) return t('CAN', undefined, ...first.kids!);
    this.listenUpdates();
    let sub;
    try {
      sub = await this.perspective.client.subscribe(
        this.perspective.uuid,
        { className: first.className!, queryJson: JSON.stringify({ where: { id } }) },
      );
    } catch (e) {
      return this.portError('ASK/CAN', e);
    }
    const handle = `live-${++this.handleCounter}`;
    const reanswer = async (ask: LiveAsk): Promise<Tree[]> => {
      let r = await this.canKids(id);
      if (await this.watchNewRoles(ask, r.roleClasses ?? [])) r = await this.canKids(id);
      return r.kids ?? [];
    };
    // A role grant or its tombstone sits on the ROLE class's instances,
    // not on the record — the CAN re-answers off a second subscription
    // per role class, watching the tombstone predicate too
    // (model_query's `links` entries are trigger predicates).
    const extraSubs: string[] = [];
    const extraRevisions = new Map<string, number>();
    for (const cls of first.roleClasses ?? []) {
      try {
        const s = await this.perspective.client.subscribe(this.perspective.uuid, {
          className: cls,
          queryJson: JSON.stringify({ links: [ROLE_GRANT_REVOKED_PREDICATE] }),
        });
        extraSubs.push(s.subscriptionId);
        extraRevisions.set(s.subscriptionId, s.revision ?? 0);
      } catch (e) {
        // Without this watch a revoked holder would keep an ALLOWED, so
        // the whole LIVE ask is refused.
        for (const id of [sub.subscriptionId, ...extraSubs]) {
          await this.perspective.client
            .disposeQuerySubscription(this.perspective.uuid, id).catch(() => undefined);
        }
        return this.portError('ASK/CAN/LIVE', e);
      }
    }
    // Judged again: a grant or revocation that landed before the watches
    // were in place reaches no subscription.
    const now = await this.canKids(id);
    if (now.refusal) {
      for (const id of [sub.subscriptionId, ...extraSubs]) {
        await this.perspective.client
          .disposeQuerySubscription(this.perspective.uuid, id).catch(() => undefined);
      }
      return now.refusal;
    }
    this.registerLive({
      handle, subscriptionId: sub.subscriptionId, classNames: [first.className!],
      queryJson: JSON.stringify({ where: { id } }), captures: [], reanswer,
      extraSubs, extraRevisions, watchedRoles: new Set(first.roleClasses ?? []),
      mirror: mirrorOf(sub.result), busy: Promise.resolve(), revision: sub.revision ?? 0,
      lastHash: contentHash(now.kids!),
      frame: (h, kids) => t('CAN', undefined, t(S.HANDLE, h), ...kids),
    });
    return t('CAN', undefined, t(S.HANDLE, handle), ...now.kids!);
  }

  /** `EMIT( INVOKE )` — judge again, then run the transition's stored actions (the executor does not). */
  private async invokeOperation(name: string, id: string): Promise<{ id?: string; refusal?: Tree }> {
    const judged = await this.canKids(id);
    if (judged.refusal) return { refusal: judged.refusal };
    const allowed = (judged.kids ?? []).find(k => k.symbol === 'ALLOWED' && get(k, SD.NAME) === name);
    const denied = (judged.kids ?? []).find(k => k.symbol === 'DENIED' && get(k, SD.NAME) === name);
    if (denied) return { refusal: refusal('not-allowed', 'INVOKE', String(get(denied, 'WHY') ?? 'denied')) };
    if (!allowed) return { refusal: refusal('not-found', 'INVOKE/NAME', `no operation '${name}'`) };
    let ops;
    try { ops = await this.operationViews(); }
    catch (e) { return { refusal: this.portError('INVOKE', e) }; }
    const op = ops.find(o => o.opName === name && o.shape === judged.className);
    if (op === undefined) return { refusal: refusal('not-found', 'INVOKE/NAME', `no operation '${name}'`) };
    const set: Record<string, unknown> = {};
    const add: Record<string, string[]> = {};
    const remove: Record<string, string[]> = {};
    for (const a of op.actions) {
      const field = a.predicate.startsWith(this.namespace)
        ? a.predicate.slice(this.namespace.length) : localName(a.predicate);
      const value = decodeLiteral(a.target);
      const asString = value === undefined || value === null ? '' : String(value);
      if (a.action === 'setSingleTarget') set[field] = value;
      else if (a.action === 'addLink') (add[field] ??= []).push(asString);
      else if (a.action === 'removeLink') (remove[field] ??= []).push(asString);
    }
    try {
      await this.perspective.mutate([{
        op: 'update', class: judged.className!, id,
        ...(Object.keys(set).length > 0 ? { set } : {}),
        ...(Object.keys(add).length > 0 ? { add } : {}),
        ...(Object.keys(remove).length > 0 ? { remove } : {}),
      }]);
    } catch (e) {
      return { refusal: this.portError('INVOKE', e) };
    }
    return { id };
  }

  private async flowPropose(
    op: Extract<FlowOp, { kind: 'propose' }>,
  ): Promise<{ id?: string; refusal?: Tree }> {
    let classes: string[] = [];
    try {
      classes = (await this.perspective.subjectClassesOf([op.run]))[op.run] ?? [];
    } catch (e) {
      return { refusal: this.portError('EMIT/PROPOSE', e) };
    }
    const runPick = classes.length > 0 ? this.pickClass(op.run, classes, 'EMIT/PROPOSE/RUN') : {};
    if (runPick.refusal !== undefined) return { refusal: runPick.refusal };
    if (runPick.name !== FLOW_INSTANCE_CLASS) {
      return { refusal: refusal('not-found', 'EMIT/PROPOSE', `no-instance: no run ${op.run}`) };
    }
    // declared-state pre-check: the executor answers `not-reachable`
    // (not-allowed) for a real state with no edge — a state the flow
    // does not declare at all is the spec's `invalid` case, and only
    // the caller can tell them apart.
    const flowOf = await this.flowOfRun(op.run);
    if (flowOf !== undefined) {
      const def = flowDefOf(flowOf);
      if (def !== undefined && flowStateOf(def, op.toState) === undefined) {
        return {
          refusal: refusal('invalid', 'EMIT/PROPOSE/TO_STATE', `no such state '${op.toState}'`),
        };
      }
    }
    let outputs: FlowOutputRef[] | undefined;
    if (op.outputs !== undefined) {
      outputs = [];
      for (const c of op.outputs.children ?? []) {
        if (c.symbol !== S.INSTANCE || typeof c.value !== 'string') {
          return {
            refusal: refusal('not-supported', 'EMIT/PROPOSE/OUTPUTS',
              'OUTPUTS takes INSTANCE children (each resolves to {className, id})'),
          };
        }
        let cls: string[] = [];
        try {
          cls = (await this.perspective.subjectClassesOf([c.value]))[c.value] ?? [];
        } catch (e) {
          return { refusal: this.portError('EMIT/PROPOSE/OUTPUTS', e) };
        }
        if (cls.length === 0) {
          return {
            refusal: refusal('not-found', 'EMIT/PROPOSE/OUTPUTS', `no instance ${c.value}`),
          };
        }
        const outPick = this.pickClass(c.value, cls, 'EMIT/PROPOSE/OUTPUTS');
        if (outPick.refusal !== undefined) return { refusal: outPick.refusal };
        outputs.push({ className: outPick.name!, id: c.value });
      }
    }
    try {
      const res = await this.perspective.proposeFlowTransition(
        op.run, op.toState,
        typeof op.rationale === 'string' ? op.rationale : undefined,
        outputs,
      );
      return { id: res.proposalUri };
    } catch (e) {
      return { refusal: this.portError('EMIT/PROPOSE', e) };
    }
  }

  /** The run's flow: `flowUri` → the registered `SHACLFlowLike`. */
  private async flowOfRun(run: string): Promise<SHACLFlowLike | undefined> {
    try {
      const r = await this.perspective.modelQuery(
        FLOW_INSTANCE_CLASS, JSON.stringify({ where: { id: run } }));
      const uri = r.instances[0]?.flowUri;
      if (typeof uri !== 'string') return undefined;
      for (const name of await this.perspective.sdnaFlows()) {
        const f = await this.perspective.getFlow(name);
        if (f !== null && f.flowUri === uri) return f;
      }
    } catch { /* no def → the executor's own checks decide */ }
    return undefined;
  }

  private async checkExpect(e: Tree): Promise<Tree | undefined> {
    const hashNode = child(e, S.HASH);
    if (hashNode === undefined || typeof hashNode.value !== 'string') {
      return refusal('invalid', 'EXPECT/HASH', 'EXPECT needs a HASH value');
    }
    const patternNode = child(e, S.PATTERN);
    const handleNode = child(e, S.HANDLE);
    let actual: string;
    if (patternNode !== undefined && typeof patternNode.value === 'string') {
      let kids: Tree[];
      if (this.isRunPattern(patternNode.value)) {
        const r = await this.runMatches(patternNode.value, undefined);
        if (!r.ok) return r.refusal;
        kids = r.value;
      } else {
        const tq = patternToModelQuery(this.sem, this.catalog, patternNode.value, undefined, { agent: this.agent });
        if (!tq.ok) return tq.refusal;
        let result;
        try {
          result = await this.perspective.modelQuery(tq.value.classNames, JSON.stringify(tq.value.query));
        } catch (err) {
          return this.portError('ASK', err);
        }
        kids = this.answerKids(result, tq.value.captures, tq.value.classNames);
      }
      actual = contentHash(kids);
    } else if (handleNode !== undefined && typeof handleNode.value === 'string') {
      const live = this.live.get(handleNode.value);
      if (live === undefined) {
        return refusal('invalid', 'EXPECT/HANDLE', `no live ask '${handleNode.value}'`);
      }
      // re-run rather than trusting lastHash — a pushed update may not
      // have flushed yet; the query is the freshest answer the live ask
      // can give
      actual = contentHash(await this.runLive(live));
    } else {
      return refusal('invalid', 'EXPECT', 'EXPECT needs a PATTERN or a HANDLE');
    }
    if (actual !== hashNode.value) {
      return refusal('invalid', 'EXPECT',
        `answer moved: expected hash ${hashNode.value}, current ${actual}`);
    }
    return undefined;
  }

  // ---- CANCEL ----

  private async onCancel(signal: Tree): Promise<Tree> {
    const kids = signal.children ?? [];
    const handle = child(signal, S.HANDLE);
    if (handle === undefined || typeof handle.value !== 'string' || kids.length !== 1) {
      return refusal('invalid', 'CANCEL', 'CANCEL takes exactly one HANDLE');
    }
    const live = this.live.get(handle.value);
    if (live === undefined) {
      return refusal('invalid', 'CANCEL/HANDLE', `no live ask '${handle.value}'`);
    }
    this.live.delete(handle.value);
    const subs = [live.subscriptionId, ...(live.extraSubs ?? [])];
    for (const s of subs) this.liveBySub.delete(s);
    this.pendingPushes.delete(handle.value);
    for (const s of subs) {
      try {
        await this.perspective.client.disposeQuerySubscription(this.perspective.uuid, s);
      } catch { /* the answer is the same whether or not the remote end agrees */ }
    }
    return t(S.RECEIPT, undefined, t(S.HANDLE, handle.value));
  }

  // ---- SIGNAL ----

  /** `SIGNAL ( TAG "t", ?TO <did>, PAYLOAD ( tree ) )` → a
   *  `sendSignalU`/`sendBroadcastU` call. The payload tree travels as
   *  one JSON literal on `ad4m://signal/<tag>` — AD4M signals carry a
   *  Perspective (a links-set); a single link is the faithful carrier
   *  (GAPS.md). */
  private async onSignal(signal: Tree): Promise<Tree> {
    const badScope = this.checkScope(signal);
    if (badScope) return badScope;
    if (this.neighbourhood === undefined) {
      return refusal('not-supported', 'SIGNAL', 'no neighbourhood on this perspective');
    }
    const tag = get(signal, S.TAG);
    if (typeof tag !== 'string') {
      return refusal('invalid', 'SIGNAL/TAG', 'SIGNAL needs a TAG');
    }
    const payload = child(signal, S.PAYLOAD);
    const payloadTree = payload?.children?.[0] ?? payload;
    if (payloadTree === undefined) {
      return refusal('invalid', 'SIGNAL/PAYLOAD', 'SIGNAL needs a PAYLOAD');
    }
    const to = get(signal, S.TO);
    if (to !== undefined && typeof to !== 'string') {
      return refusal('invalid', 'SIGNAL/TO', 'TO takes an agent id');
    }
    const wire = {
      links: [{
        source: 'ad4m://self',
        predicate: `ad4m://signal/${encodeURIComponent(tag)}`,
        target: `literal:string:${encodeURIComponent(JSON.stringify(stripProv(payloadTree)))}`,
      }],
    };
    try {
      if (to !== undefined) await this.neighbourhood.sendSignalU(to, wire);
      else await this.neighbourhood.sendBroadcastU(wire, false);
    } catch (e) {
      return this.portError('SIGNAL', e);
    }
    return receipt();
  }

  /** Neighbourhood signals → `signal:<tag>` listeners, provenance
   *  `author` + `via` the scope address (level hosted — the `U` send
   *  writes no proof). */
  private ensureSignalHandler(): void {
    if (this.neighbourhood === undefined || this.signalHandler !== undefined) return;
    this.signalHandler = (expr) => {
      // The executor delivers link expressions (`{author, data: {source,
      // predicate, target}}`); a plain link is accepted too.
      const links = expr.data.links.map(l => ((l as { data?: Ad4mLink }).data ?? l) as Ad4mLink);
      const link = links.find(l => typeof l.predicate === 'string'
        && l.predicate.startsWith('ad4m://signal/'));
      if (link === undefined) return;
      const tag = decodeURIComponent(link.predicate!.slice('ad4m://signal/'.length));
      const decoded = decodeLiteral(link.target);
      let tree: Tree | undefined;
      if (typeof decoded === 'string') {
        try { tree = JSON.parse(decoded) as Tree; } catch { tree = undefined; }
      }
      if (tree === undefined) return;
      const received: Tree = {
        ...tree,
        provenance: { author: expr.author, time: expr.timestamp, via: this.address },
      };
      for (const l of this.signalListeners.get(tag) ?? []) l(received);
    };
    this.neighbourhood.addSignalHandler(this.signalHandler);
  }

  // ---- RESOLVE ----

  /** `RESOLVE ( GET <url> )` → `expression.get`; `RESOLVE ( PUT ( KIND
   *  <lang>, VALUE ( tree ) ) )` → `expression.create` — the tree
   *  serialized to JSON. The language kind passes straight through as
   *  `languageAddress`: a language the executor does not host errors
   *  back `not-supported`. */
  private async onResolve(signal: Tree): Promise<Tree> {
    if (this.expressions === undefined) {
      return refusal('not-supported', 'RESOLVE', 'no expression service on this host');
    }
    for (const c of signal.children ?? []) {
      if (c.symbol !== S.GET && c.symbol !== S.PUT) {
        return refusal('invalid', `RESOLVE/${c.symbol}`, 'expected GET or PUT');
      }
    }
    const getNode = child(signal, S.GET);
    const putNode = child(signal, S.PUT);
    if (getNode !== undefined) {
      const addr = getNode.value;
      if (typeof addr !== 'string') {
        return refusal('invalid', 'RESOLVE/GET', 'GET needs an address value');
      }
      try {
        const e = await this.expressions.get(addr);
        if (e === null || e === undefined) return refusal('not-found', 'RESOLVE/GET', `no expression ${addr}`);
        return { ...expressionTree(e.data), provenance: { author: e.author, time: e.timestamp } };
      } catch (e) {
        return this.portError('RESOLVE/GET', e);
      }
    }
    if (putNode !== undefined) {
      const kind = get(putNode, 'KIND');
      const value = child(putNode, S.VALUE);
      const payload = value?.children?.[0]
        ?? (value !== undefined ? { symbol: S.VALUE, value: value.value } : undefined);
      if (payload === undefined) {
        return refusal('invalid', 'RESOLVE/PUT/VALUE', 'PUT needs a VALUE');
      }
      if (typeof kind !== 'string') {
        return refusal('invalid', 'RESOLVE/PUT/KIND', 'PUT needs a KIND language');
      }
      try {
        const url = await this.expressions.create(expressionContent(payload), kind);
        return receipt(url);
      } catch (e) {
        return this.portError('RESOLVE/PUT/KIND', e);
      }
    }
    return refusal('invalid', 'RESOLVE', 'RESOLVE takes a GET or a PUT');
  }

  // ---- DESCRIBE ----

  private async onDescribe(signal: Tree): Promise<Tree> {
    for (const c of signal.children ?? []) {
      if (c.symbol !== S.SCOPE) {
        return refusal('not-supported', `DESCRIBE/${c.symbol}`);
      }
    }
    const badScope = this.checkScope(signal);
    if (badScope) return badScope;

    await this.ensureShapes();

    const symbolTable = t(S.SYMBOL_TABLE, undefined,
      ...this.catalog.symbols().map(s => t(S.SYMBOL, s)));
    const shapes = [...this.catalog.shapes.values()].map(m =>
      m.def ?? shapeJsonToShapeDef(this.shapeJsons.get(m.symbol) ?? { target_class: `${this.namespace}${m.name}`, properties: [] }));
    let flows: Tree[] = [];
    try {
      for (const name of await this.perspective.sdnaFlows()) {
        const f = await this.perspective.getFlow(name);
        flows.push(f !== null ? linksToFlowTree(f.flowUri, f.toLinks()) : t(SD.FLOW, undefined, t(SD.NAME, name)));
      }
    } catch { /* a perspective without flows describes none */ }

    const dna = t(S.SOCIAL_DNA, undefined, symbolTable, ...shapes, ...flows);
    return t(S.DESCRIPTION, undefined, dna, capabilitiesTree({
      multiAgent: this.viewFor !== undefined,
      signal: this.neighbourhood !== undefined,
      resolve: this.expressions !== undefined,
    }));
  }

  // ---- errors ----

  /** An executor error → a REFUSAL; a known `data.kind` maps to the
   *  matching REFUSAL kind and is kept in the message either way. */
  private portError(what: string, e: unknown): Tree {
    return refusal(errorKind(e), what, errorMessage(e));
  }
}

/** The `as()` answer when no second-agent wiring exists — a scope
 *  whose every send refuses `not-allowed` (the executor can only sign
 *  as its own agent). */
function refuseScope(agent: string): Scope {
  return {
    send: (signal: Tree) => Promise.resolve(
      refusal('not-allowed', signal.symbol,
        `no view for ${agent} — a second agent is a second executor`),
    ),
    on: () => () => undefined,
  };
}

/** The `inputTypes` a stored SHACLFlow declares (`addFlow` wrote them
 *  as one JSON literal). */
function flowInputTypes(flow: SHACLFlowLike): string[] {
  for (const l of flow.toLinks()) {
    if (l.predicate === 'ad4m://inputTypes') {
      try {
        const v = JSON.parse(decodeLiteral(l.target) as string) as string[];
        return Array.isArray(v) ? v : [];
      } catch { return []; }
    }
  }
  return [];
}

/** Rebuild a `FlowDef` from stored SHACLFlow links (only the fields
 *  the adapter's own checks need: state names). */
function flowDefOf(flow: SHACLFlowLike): import('@ad4m-spec/core').FlowDef | undefined {
  const tree = linksToFlowTree(flow.flowUri, flow.toLinks());
  const r = readFlowDef(tree);
  return 'error' in r ? undefined : r.def;
}

/** Executor `data.kind` → REFUSAL kind; anything unknown is `invalid`
 *  with the executor's own kind left in the message. The flow refusal
 *  union (`FlowRefusal` — core/src/generated/api/FlowRefusal.ts)
 *  lands here: `no-instance`/`no-proposal` are `not-found`, the move
 *  refusals are `not-allowed`. */
function errorKind(e: unknown): import('@ad4m-spec/core').RefusalKind {
  const k = (e as { data?: { kind?: string } })?.data?.kind;
  switch (k) {
    case 'notFound': case 'no-instance': case 'no-proposal': case 'not-found':
    case 'expressionNotFound':
      return 'not-found';
    case 'alreadyExists': case 'already-exists':
      return 'already-exists';
    case 'timeout': return 'timeout';
    case 'unavailable': case 'offline': return 'unavailable';
    case 'notAllowed': case 'unauthorized': case 'forbidden':
    // the FlowRefusal move refusals:
    case 'not-reachable': case 'guard-unmet': case 'contested':
    case 'not-terminal': case 'different-outputs': case 'stale-proposal':
    case 'not-engine-visible': case 'evidence-unreproducible':
    case 'not-your-proposal': case 'output-not-instance':
    case 'outputs-uncommitted': case 'outputs-mismatch':
      return 'not-allowed';
    case 'notSupported': case 'not-supported':
    case 'unknownLanguage': case 'languageNotInstalled': case 'unsupportedUrl':
      return 'not-supported';
    default: return 'invalid';
  }
}

/** Adapter where-ops → the `PropertyCondition` subset a flow
 *  `ModelQuery` declares — SHACLFlow.ts L32-39 lists
 *  shorthand/`equals`/`in`/`exists`/`matches`, but the executor bails
 *  on `exists`/`matches` at `where_condition` (flow_evaluator.rs L596):
 *  a guard carrying them errors, it does not mis-answer. The adapter
 *  therefore refuses what it cannot say — `{some:{}}` presence,
 *  `{contains:""}` scalar presence and every other ops form return
 *  null → `not-supported`. */
function conditionsToModelQuery(where: WhereClause): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(where)) {
    if (v === undefined) continue;
    if (k === 'OR' || k === 'AND' || k === 'NOT') {
      const inner = Array.isArray(v)
        ? (v as WhereClause[]).map(conditionsToModelQuery)
        : [conditionsToModelQuery(v as WhereClause)];
      if (inner.some(x => x === null)) return null;
      out[k] = inner;
      continue;
    }
    if (k === 'author' || k === 'producedByFlow') return null;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      const ops = v as Record<string, unknown>;
      const keys = Object.keys(ops);
      if (keys.length === 1 && 'eq' in ops) { out[k] = { equals: ops.eq }; continue; }
      if (keys.length === 1 && 'in' in ops) { out[k] = { in: ops.in }; continue; }
      return null;
    }
    out[k] = Array.isArray(v) ? { in: v } : v;
  }
  return out;
}

/** The message part of a REFUSAL tree (for rewrapping). */
function stripPrefix(refusalTree: Tree): string {
  return (get(refusalTree, 'MESSAGE') as string) ?? '';
}

/** The provenance a received signal drops — the wire's author+time
 *  replace it (delivery stamps its own). */
function stripProv(tree: Tree): Tree {
  const { provenance: _p, ...rest } = tree;
  return rest as Tree;
}

/** Hash of an answer's content: the MATCH children of a MATCHES tree. */
function contentHash(kids: Tree[]): string {
  return answerHash(t(S.MATCHES, undefined, ...kids));
}

function errorMessage(e: unknown): string {
  const err = e as { data?: { kind?: string }; message?: string };
  const kind = err?.data?.kind;
  return kind !== undefined ? `${kind}: ${err.message ?? ''}` : (err?.message ?? String(e));
}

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

/** The executor's `concurrentWrite` (409): another write changed links a
 *  `set` replaced while the call ran, and nothing was written. The call
 *  says to send it again; an EMIT is not conditional (EXPECT was checked
 *  before), so it is sent again, a few times, with a growing pause. */
export async function mutateRetrying<R>(call: () => Promise<R>, tries = 5): Promise<R> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call();
    } catch (e) {
      const text = `${(e as { data?: { kind?: string } })?.data?.kind ?? ''} ${(e as Error)?.message ?? ''}`;
      if (attempt >= tries || !/concurrentWrite|Another write changed/.test(text)) throw e;
      await new Promise(r => setTimeout(r, 40 * 2 ** attempt + Math.random() * 40));
    }
  }
}
