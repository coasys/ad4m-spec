/**
 * port.ts — the narrow seam between this adapter and an AD4M perspective.
 *
 * `Ad4mPerspectivePort` names ONLY the perspective methods the adapter
 * calls, re-declared with the signatures of `PerspectiveProxy` (and the
 * `PerspectiveClient` it exposes for live queries) as read from the ad4m
 * repo, branch dev, commit 942b05b88c02dd48354da4369a1607c9ef3155b4:
 *
 *   core/src/perspectives/PerspectiveProxy.ts   (modelQuery L534, shapes
 *      L937/L946, mutate L1120, subjectClassesOf, sdnaFlows L862,
 *      addFlow L990, getFlow L1046, flow calls L396-L464)
 *   core/src/perspectives/PerspectiveClient.ts  (subscribe L241,
 *      onQueryUpdate L270, disposeQuerySubscription L281)
 *   core/src/perspectives/LiveQuery.ts          (Subscribed, QueryUpdate)
 *   core/src/generated/api/*                    (wire types, copied below)
 *
 * A real `PerspectiveProxy` satisfies this interface structurally — no
 * `@coasys/ad4m` import exists here on purpose: the wire types below are
 * local copies of the generated `ts-rs` output, renamed where the name is
 * generic (`Subscribed`, `QueryUpdate`).
 */

// ---- Wire types (copies of core/src/generated/api/*) ----

/** `Link` — one triple as stored. */
export interface Ad4mLink {
  predicate: string | null;
  source: string;
  target: string;
}

/** `ShapeAction` — one action entry on a shape (setter/adder/remover/…). */
export interface Ad4mShapeAction {
  action: string;
  source: string;
  predicate: string;
  target: string;
  local?: boolean;
}

/** `PropertyShapeJson` — one property entry of a registered shape. Only the
 *  fields the adapter reads/writes are listed; extra fields pass through. */
export interface PropertyShapeJson {
  path: string;
  name?: string;
  datatype?: string;
  node_kind?: string;
  min_count?: number;
  max_count?: number;
  writable?: boolean;
  local?: boolean;
  resolve_language?: string;
  collection?: boolean;
  /** CRDT ordering strategy of a collection (`ad4m://ordering`,
   *  shacl_parser `ordering`): `linkedList`. Absent = timestamp order. */
  ordering?: string;
  setter?: Ad4mShapeAction[];
  adder?: Ad4mShapeAction[];
  remover?: Ad4mShapeAction[];
  getter?: string;
  class?: string;
  relation_kind?: string;
  target_class_name?: string;
  filter?: boolean;
  interpretation_hint?: string;
  has_value?: string;
  in?: Array<{ value: string; label?: string }>;
  [extra: string]: unknown;
}

/** `ShapeJson` — what `perspective.registerShapes` takes and
 *  `perspective.shapes` answers (`SHACLShape.toJSON()`). */
export interface ShapeJson {
  node_shape_uri?: string;
  target_class: string;
  properties: PropertyShapeJson[];
  interpretation_hint?: string;
  constructor_actions?: Ad4mShapeAction[];
  destructor_actions?: Ad4mShapeAction[];
  parent_shapes?: string[];
  abstract?: boolean;
  [extra: string]: unknown;
}

/** `RegisterResult`. */
export interface RegisterResult {
  unchanged: string[];
  written: string[];
  generation: number;
}

/** `MutateOp` — one write of a `mutate` call. */
export type MutateOp =
  | { op: 'create'; class: string; id?: string; values?: Record<string, unknown>; parent?: ParentRef }
  | {
    op: 'update'; class: string; id: string;
    set?: Record<string, unknown>;
    add?: Record<string, string[]>;
    remove?: Record<string, string[]>;
  }
  | { op: 'delete'; class: string; id: string };

/** `ParentRef`. */
export type ParentRef =
  | { id: string; relation: string; model?: string }
  | { id: string; predicate: string }
  | { id: string };

/** `Returns`. */
export type Returns =
  | { kind: 'none' }
  | { kind: 'ids' }
  | { kind: 'rows'; properties?: string[] };

/** `PerspectiveMutateResult`. */
export interface PerspectiveMutateResult {
  ids: string[];
  rows?: Array<Record<string, unknown> | null>;
}

/** `MutateOptions` (`PerspectiveMutateParams` minus `uuid`/`ops`). */
export interface MutateOptions {
  batch?: string;
  returns?: Returns;
}

/** `PerspectiveSubscribed` — reply to `perspective.subscribe`. */
export interface Subscribed {
  subscriptionId: string;
  result: unknown;
  revision: number;
}

/** `QuerySubscriptionUpdate` — a `query-subscription-update` event. */
export interface QueryUpdate {
  subscriptionId: string;
  revision: number;
  ids?: string[];
  upsert?: unknown[];
  totalCount?: number;
  added?: unknown[];
  removed?: unknown[];
  result?: unknown;
}

/** `QueryUpdatesLagged`. */
export interface QueryLagged {
  lagged: true;
}

/** `FlowStateEntry`. */
export interface FlowStateEntry {
  instance: string;
  currentState: string | null;
  derivedAt: string | null;
}

/** `FlowOutputRef` (FlowInstance.ts). */
export interface FlowOutputRef {
  className: string;
  id: string;
}

/** `FlowFireOutcome` (FlowInstance.ts). */
export interface FlowFireOutcome {
  instanceUri: string;
  fromState: string;
  toState: string;
  voters: string[];
  contributingProposalUris: string[];
}

/** `FlowProposeResult` (FlowInstance.ts) — fields a caller reads. */
export interface FlowProposeResult {
  proposalUri: string;
  minted: boolean;
  recordedVote: boolean;
  outcomes: FlowFireOutcome[];
  derivedState?: unknown;
  contested?: unknown;
}

/** Structural `SHACLShape`: `registerShapes` calls `toJSON()` on each entry. */
export interface SHACLShapeLike {
  toJSON(): ShapeJson;
}

/** Structural `SHACLFlow`: `addFlow` writes `flow.toLinks()` under
 *  `flow.flowUri` — both are all this adapter's port needs. */
export interface SHACLFlowLike {
  readonly flowUri: string;
  toLinks(): Ad4mLink[];
}

/** Structural row of `perspective.shapes`: the SDK's `RegisteredShape`. */
export interface RegisteredShapeLike {
  name: string;
  shape: SHACLShapeLike;
  hash: string;
}

/** `CallOptions` — only the signal matters to the adapter. */
export interface CallOptions {
  signal?: AbortSignal;
}

// ---- Signals / expressions / home (wire types, copied too) ----

/** `PerspectiveUnsignedInput` — the unsigned payload of
 *  `sendSignalU`/`sendBroadcastU`: a links-set like `Perspective`,
 *  without proofs. */
export interface PerspectiveUnsignedInput {
  links: Ad4mLink[];
}

/** `PerspectiveExpression` — what `addSignalHandler` handlers receive:
 *  a signed links-set. */
export interface PerspectiveExpressionLike {
  author: string;
  timestamp: string;
  data: PerspectiveUnsignedInput;
  proof?: { signature?: string; key?: string; valid?: boolean };
}

/** `ExpressionRendered` — an `expression.get` answer
 *  (`ExpressionGeneric` fields). `data` is the language's serialized
 *  content (the adapter stores JSON trees). */
export interface ExpressionRenderedLike {
  author: string;
  timestamp: string;
  data: string;
  proof?: { signature?: string; key?: string; valid?: boolean };
}

// ---- The ports ----

/**
 * The `PerspectiveClient` calls a live query needs (`PerspectiveProxy`
 * exposes its client as `perspective.client`; a fake supplies its own).
 * Wire notes: `subscribe` takes the SDK's `LiveQueryText` —
 * `{sparql}` or `{className: string | string[], queryJson}` (the client
 * expands a list to `classNames` on the wire itself); updates arrive via
 * `onQueryUpdate` — `modelQuery` results as `{ids, upsert, totalCount}` diffs,
 * or the whole result as `result`.
 */
export interface Ad4mPerspectiveClientPort {
  subscribe(
    uuid: string,
    query: { sparql: string } | { className: string | string[]; queryJson: string },
    options?: CallOptions,
  ): Promise<Subscribed>;
  onQueryUpdate(cb: (update: QueryUpdate | QueryLagged) => void): () => void;
  disposeQuerySubscription(uuid: string, subscriptionId: string): Promise<boolean>;
  resyncSubscription(uuid: string, subscriptionId: string): Promise<{ revision: number; result: unknown }>;
}

/**
 * The perspective calls the adapter needs — a structural subset of
 * `PerspectiveProxy` (commit 942b05b). A real proxy satisfies it;
 * `test/fake-perspective.ts` implements it in memory.
 */
export interface Ad4mPerspectivePort {
  uuid: string;
  client: Ad4mPerspectiveClientPort;

  /** `modelQuery(className, queryJson, options?)` — one-shot or
   *  several-class union query. The result is `{instances, totalCount?,
   *  nextCursor?}`; hydrated instance fields sit next to `id`,
   *  `__subjectClass`, `__subjectClasses`, `__links`, `author`,
   *  `timestamp`, `createdAt`, `updatedAt`. */
  modelQuery(
    className: string | string[],
    queryJson: string,
    options?: CallOptions,
  ): Promise<{ instances: any[]; totalCount?: number; nextCursor?: string }>;

  /** `mutate(ops, {batch?, returns?})` — an ordered op list, one commit. */
  mutate(ops: MutateOp[], options?: MutateOptions): Promise<PerspectiveMutateResult>;

  /** `registerShapes(shapes)` — installs SDNA. Takes `SHACLShape`s in the
   *  SDK; anything with `toJSON(): ShapeJson` satisfies the wire. */
  registerShapes(shapes: SHACLShapeLike[]): Promise<RegisterResult>;

  /** `shapes(names?)` — the registered shapes: `{name, shape, hash}`
   *  where `name` is the target class's local name. */
  shapes(names?: string[]): Promise<RegisteredShapeLike[]>;

  /** `subjectClassesOf(uris)` — uri -> its class IRIs, most specific first. */
  subjectClassesOf(uris: string[]): Promise<Record<string, string[]>>;

  // -- flows (used by DESCRIBE; EMIT flow ops stay refused for now) --
  sdnaFlows(): Promise<string[]>;
  getFlow(name: string): Promise<SHACLFlowLike | null>;
  addFlow(name: string, flow: SHACLFlowLike): Promise<void>;

  proposeFlowTransition(
    instanceUri: string, toState: string, rationale?: string, outputs?: FlowOutputRef[],
  ): Promise<FlowProposeResult>;
  acceptFlowProposal(proposalUri: string): Promise<FlowFireOutcome[]>;
  rejectFlowProposal(proposalUri: string): Promise<number>;
  flowStates(instances?: string[]): Promise<FlowStateEntry[]>;
}

/**
 * The `NeighbourhoodProxy` calls SIGNAL needs — present only when the
 * perspective is a neighbourhood (the app hands the proxy it got from
 * `neighbourhood.joinFromUrl`/`publishFromPerspective` to the adapter).
 * Signatures as read on commit 942b05b
 * (core/src/neighbourhood/NeighbourhoodProxy.ts L66-L102): the `U`
 * variants send unsigned `PerspectiveUnsignedInput` payloads — spec
 * signals carry no proof (level hosted).
 */
export interface Ad4mNeighbourhoodPort {
  sendSignalU(remoteAgentDid: string, payload: PerspectiveUnsignedInput): Promise<boolean>;
  sendBroadcastU(
    payload: PerspectiveUnsignedInput, loopback?: boolean, options?: CallOptions,
  ): Promise<boolean>;
  addSignalHandler(handler: (payload: PerspectiveExpressionLike) => void): void;
  removeSignalHandler(handler: (payload: PerspectiveExpressionLike) => void): void;
}

/**
 * The `ExpressionClient` calls RESOLVE needs
 * (core/src/expression/ExpressionClient.ts L54/L83): `get` answers the
 * rendered expression, `create` stores `content` under the language and
 * returns its URL. The adapter serializes trees to JSON and stores them
 * under the `mem` language — the only one the reference scope hosts.
 */
export interface Ad4mExpressionPort {
  get(url: string, alwaysGet?: boolean): Promise<ExpressionRenderedLike>;
  create(content: unknown, languageAddress: string): Promise<string>;
}

/**
 * The client calls a home scope needs
 * (core/src/agent/AgentClient.ts `me` L99, core/src/perspectives/
 * PerspectiveClient.ts `all` L106 / `byUUID` L120 / `add`, and
 * core/src/neighbourhood/NeighbourhoodClient.ts `joinFromUrl` L51 /
 * `publishFromPerspective` L34). `me`/`all` are mirror `Live` entries
 * in the SDK — anything thenable satisfies the port.
 */
export interface Ad4mAgentPort {
  /** `agent.me()` — the DID, and the agent's public perspective
   *  (its profile links) where the client has one. */
  me(): Promise<{ did: string; perspective?: { links: { data: Ad4mLink }[] } | null }>;
  /** `agent.byDID(did)` — another agent's public perspective. Absent:
   *  the home answers only its own agent's PROFILE. */
  byDID?(did: string): Promise<{ did?: string; perspective?: { links: { data: Ad4mLink }[] } | null } | null>;
  /** `agent.mutatePublicPerspective` — links added, link expressions
   *  removed. Preferred for a PROFILE write. */
  mutatePublicPerspective?(mutations: { additions: Ad4mLink[]; removals: { data: Ad4mLink }[] }): Promise<unknown>;
  /** `agent.updatePublicPerspective` — the whole new link set (a fake's
   *  form). Absent with no mutate: a PROFILE write is refused. */
  updatePublicPerspective?(perspective: { links: Ad4mLink[] }): Promise<unknown>;
}

/** A `PerspectiveHandle` — only the fields the home scope reads. */
export interface PerspectiveHandleLike {
  uuid: string;
  name?: string;
  /** `neighbourhood.sharedUrl` when the perspective backs a neighbourhood. */
  sharedUrl?: string;
  /** The perspective's sync state (`PerspectiveState`), when known. */
  state?: string | null;
}

export interface Ad4mPerspectivesPort {
  all(): Promise<PerspectiveHandleLike[]>;
  byUUID(uuid: string): Promise<PerspectiveHandleLike | null>;
  add(name: string): Promise<PerspectiveHandleLike>;
  remove(uuid: string): Promise<PerspectiveHandleLike | null>;
}

export interface Ad4mNeighbourhoodsPort {
  joinFromUrl(url: string, options?: CallOptions): Promise<PerspectiveHandleLike>;
  publishFromPerspective(
    perspectiveUUID: string, linkLanguage: string, meta: PerspectiveUnsignedInput,
  ): Promise<string>;
  /** `neighbourhood.otherAgents(uuid)` — the other members. Absent:
   *  `/SCOPE` carries no MEMBER children. */
  otherAgents?(perspectiveUUID: string): Promise<string[]>;
}
