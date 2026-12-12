/**
 * scope.ts — `createAd4mScope`: a spec `Scope` whose signals are carried
 * out by an AD4M perspective through `Ad4mPerspectivePort`.
 *
 *   ASK      -> patternToModelQuery + `modelQuery` (+`subscribe` for LIVE,
 *               re-answers pushed through `onQueryUpdate`)
 *   EMIT     -> emitToOps + `registerShapes` (model installs) + `mutate`
 *   DESCRIBE -> `shapes` + `sdnaFlows` + a hand-written CAPABILITIES
 *   CANCEL   -> `disposeQuerySubscription`
 *   SIGNAL, RESOLVE, flows, ENVELOPE/FOR, `~<>"#` in patterns, `!`, `%`,
 *   other EMIT ops -> REFUSAL `not-supported` with WHAT
 *
 * Single-agent rule (as the spec wants it): a signal naming an author
 * other than the scope's agent is refused `not-allowed` — the executor
 * can only sign as its own agent anyway.
 */

import {
  type Tree, type Scope, t, child, get,
  S, SD, refusal, receipt, matchNode, answerHash, symbolName,
} from '@ad4m-spec/core';
import {
  type SemTable, createBindingTable, ensureSymbol, installModelSymbols,
} from '@ad4m-spec/ceptr-binding';
import {
  type Ad4mPerspectivePort, type QueryUpdate, type QueryLagged,
} from './port.js';
import { ModelCatalog, shapeToModel, localName } from './shapes.js';
import type { ShapeJson } from './port.js';
import { patternToModelQuery, type TranslatedQuery, type CapturePlan } from './query.js';
import { emitToOps } from './emit.js';
import { rowsToMatches } from './rows.js';
import { capabilitiesTree } from './capabilities.js';

export interface Ad4mScopeOptions {
  perspective: Ad4mPerspectivePort;
  /** Agent id (DID) this scope signs for — `by:$self`, AUTHOR checks. */
  agent: string;
  /** URI namespace for class/predicate URIs minted by modelToShape. */
  namespace?: string;
  /** The scope's own address — SCOPE children are checked against it. */
  address?: string;
}

interface LiveAsk {
  handle: string;
  subscriptionId: string;
  classNames: string[];
  queryJson: string;
  captures: CapturePlan[];
  /** contentHash of the last answer sent for this ask. */
  lastHash: string;
}

export function createAd4mScope(opts: Ad4mScopeOptions): Scope {
  return new Ad4mScope(opts);
}

class Ad4mScope implements Scope {
  private readonly perspective: Ad4mPerspectivePort;
  private readonly agent: string;
  private readonly namespace: string;
  private readonly address: string;

  private sem: SemTable = createBindingTable();
  private catalog = new ModelCatalog();
  private shapeJsons = new Map<string, ShapeJson>(); // symbol -> registered shape
  private modelsLoaded = false;
  private live = new Map<string, LiveAsk>();
  private listeners = new Map<string, Set<(answer: Tree) => void>>();
  private handleCounter = 0;
  private unlistenUpdates?: () => void;

  constructor(opts: Ad4mScopeOptions) {
    this.perspective = opts.perspective;
    this.agent = opts.agent;
    this.namespace = opts.namespace ?? 'spec://';
    this.address = opts.address ?? `perspective://${opts.perspective.uuid}`;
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
        case S.SIGNAL: return refusal('not-supported', 'SIGNAL');
        case S.RESOLVE: return refusal('not-supported', 'RESOLVE');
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
  private async ensureModels(): Promise<void> {
    if (this.modelsLoaded) return;
    this.modelsLoaded = true;
    const regs = await this.perspective.shapes();
    for (const r of regs) {
      const json = r.shape.toJSON();
      this.catalog.addShape(json);
      const entry = this.catalog.get(symbolName(localName(json.target_class)));
      if (entry !== undefined) {
        this.shapeJsons.set(entry.symbol, json);
        for (const s of [entry.symbol, ...entry.fields.keys()]) ensureSymbol(this.sem, s);
      }
    }
  }

  // ---- ASK ----

  private async onAsk(signal: Tree): Promise<Tree> {
    for (const c of signal.children ?? []) {
      if (!([S.SCOPE, S.PATTERN, S.ENVELOPE, S.LIVE] as string[]).includes(c.symbol)) {
        return refusal('not-supported', `ASK/${c.symbol}`);
      }
    }
    const badScope = this.checkScope(signal);
    if (badScope) return badScope;

    const patternNode = child(signal, S.PATTERN);
    if (patternNode === undefined || typeof patternNode.value !== 'string') {
      return refusal('invalid', 'ASK/PATTERN', 'a string PATTERN is required');
    }
    const env = child(signal, S.ENVELOPE);
    const live = child(signal, S.LIVE) !== undefined;

    await this.ensureModels();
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

    // LIVE: `perspective.subscribe` answers with the first result itself
    let sub;
    try {
      sub = await this.perspective.client.subscribe(
        this.perspective.uuid,
        { className: classNames.length === 1 ? classNames[0] : classNames, queryJson },
      );
    } catch (e) {
      return this.portError('ASK', e);
    }
    this.listenUpdates();
    const kids = this.answerKids(sub.result, captures, classNames);
    const handle = `live-${++this.handleCounter}`;
    this.live.set(handle, {
      handle, subscriptionId: sub.subscriptionId, classNames, queryJson, captures,
      lastHash: contentHash(kids),
    });
    return t(S.MATCHES, undefined, t(S.HANDLE, handle), ...kids);
  }

  private answerKids(result: unknown, captures: CapturePlan[], classNames: string[]): Tree[] {
    const r = result as { instances?: any[]; totalCount?: number };
    const kids: Tree[] = [];
    if (r?.totalCount !== undefined) kids.push(t(S.TOTAL, r.totalCount));
    kids.push(...rowsToMatches(r?.instances ?? [], captures, classNames[0]));
    return kids;
  }

  // ---- live updates ----

  private listenUpdates(): void {
    if (this.unlistenUpdates !== undefined) return;
    this.unlistenUpdates = this.perspective.client.onQueryUpdate(
      (update: QueryUpdate | QueryLagged) => { void this.onUpdate(update); },
    );
  }

  private async onUpdate(update: QueryUpdate | QueryLagged): Promise<void> {
    if ('lagged' in update && update.lagged === true) {
      // the socket dropped updates: resync every live ask
      for (const live of this.live.values()) {
        try {
          const r = await this.perspective.client.resyncSubscription(
            this.perspective.uuid, live.subscriptionId);
          this.maybePush(live, r.result);
        } catch { /* a dead subscription is cleaned up at CANCEL */ }
      }
      return;
    }
    const up = update as QueryUpdate;
    const live = [...this.live.values()].find(l => l.subscriptionId === up.subscriptionId);
    if (live === undefined) return;
    if (up.result !== undefined) {
      this.maybePush(live, up.result);
      return;
    }
    // a diff ({ids,upsert,totalCount}): re-running the query is the simple
    // correct answer — `applyUpdate`/`resyncSubscription` are the
    // alternatives a real integration may prefer (GAPS.md)
    try {
      const result = await this.perspective.modelQuery(live.classNames, live.queryJson);
      this.maybePush(live, result);
    } catch { /* a refused query pushes nothing */ }
  }

  private maybePush(live: LiveAsk, result: unknown): void {
    const kids = this.answerKids(result, live.captures, live.classNames);
    const h = contentHash(kids);
    if (h === live.lastHash) return;
    live.lastHash = h;
    const pushed = t(S.MATCHES, undefined, t(S.HANDLE, live.handle), ...kids);
    for (const l of this.listeners.get(live.handle) ?? []) l(pushed);
  }

  /** Re-run a live ask's query (EXPECT with HANDLE uses the same path as
   *  a pushed answer would carry). */
  private async runLive(live: LiveAsk): Promise<Tree[]> {
    const result = await this.perspective.modelQuery(live.classNames, live.queryJson);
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

    await this.ensureModels();

    // EXPECTs pin earlier answers before anything is written
    for (const e of expects) {
      const r = await this.checkExpect(e);
      if (r) return r;
    }

    const plan = await emitToOps(
      opTrees, this.catalog,
      async uri => {
        const classes = (await this.perspective.subjectClassesOf([uri]))[uri];
        return classes !== undefined && classes.length > 0 ? localName(classes[0]) : undefined;
      },
      this.namespace,
    );
    if (!plan.ok) return plan.refusal;

    // installs first — they do NOT ride the mutate's atomicity (GAPS.md)
    if (plan.value.installs.length > 0) {
      try {
        await this.perspective.registerShapes(
          plan.value.installs.map(i => ({ toJSON: () => i.shape })),
        );
      } catch (e) {
        return this.portError('EMIT/CREATE/MODEL', e);
      }
      for (const i of plan.value.installs) {
        this.catalog.addDef(i.def);
        this.shapeJsons.set(symbolName(get(i.def, SD.NAME) as string), i.shape);
        installModelSymbols(this.sem, i.def);
      }
    }

    if (plan.value.ops.length === 0) return receipt();

    let result;
    try {
      result = await this.perspective.mutate(plan.value.ops);
    } catch (e) {
      return this.portError('EMIT', e);
    }
    const ids: string[] = [];
    plan.value.ops.forEach((op, i) => {
      if (op.op === 'create') ids.push(result.ids[i]);
    });
    return receipt(...ids);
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
      const tq = patternToModelQuery(this.sem, this.catalog, patternNode.value, undefined, { agent: this.agent });
      if (!tq.ok) return tq.refusal;
      let result;
      try {
        result = await this.perspective.modelQuery(tq.value.classNames, JSON.stringify(tq.value.query));
      } catch (err) {
        return this.portError('ASK', err);
      }
      actual = contentHash(this.answerKids(result, tq.value.captures, tq.value.classNames));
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
    try {
      await this.perspective.client.disposeQuerySubscription(
        this.perspective.uuid, live.subscriptionId);
    } catch { /* the answer is the same whether or not the remote end agrees */ }
    return t(S.RECEIPT, undefined, t(S.HANDLE, handle.value));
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

    await this.ensureModels();

    const symbolTable = t(S.SYMBOL_TABLE, undefined,
      ...this.catalog.symbols().map(s => t(S.SYMBOL, s)));
    const models = [...this.catalog.models.values()].map(m =>
      m.def ?? shapeToModel(this.shapeJsons.get(m.symbol) ?? { target_class: `${this.namespace}${m.name}`, properties: [] }));
    let flows: Tree[] = [];
    try {
      const names = await this.perspective.sdnaFlows();
      flows = names.map(n => t(SD.FLOW, undefined, t(SD.NAME, n)));
    } catch { /* a perspective without flows describes none */ }

    const dna = t(S.SOCIAL_DNA, undefined, symbolTable, ...models, ...flows);
    return t(S.DESCRIPTION, undefined, dna, capabilitiesTree());
  }

  // ---- errors ----

  /** An executor error → a REFUSAL; a known `data.kind` maps to the
   *  matching REFUSAL kind and is kept in the message either way. */
  private portError(what: string, e: unknown): Tree {
    return refusal(errorKind(e), what, errorMessage(e));
  }
}

/** Executor `data.kind` → REFUSAL kind; anything unknown is `invalid`
 *  with the executor's own kind left in the message. */
function errorKind(e: unknown): import('@ad4m-spec/core').RefusalKind {
  const k = (e as { data?: { kind?: string } })?.data?.kind;
  switch (k) {
    case 'notFound': case 'no-instance': case 'no-proposal': case 'not-found':
      return 'not-found';
    case 'alreadyExists': case 'already-exists':
      return 'already-exists';
    case 'timeout': return 'timeout';
    case 'unavailable': case 'offline': return 'unavailable';
    case 'notAllowed': case 'unauthorized': case 'forbidden': return 'not-allowed';
    case 'notSupported': return 'not-supported';
    default: return 'invalid';
  }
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
