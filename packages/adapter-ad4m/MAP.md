# MAP: spec operation → adapter code → AD4M calls

This file is a guide to the adapter. For each operation in
[`spec/API.md`](../../spec/API.md), with the same receptor sections
(AGENT / LANGUAGE / PERSPECTIVE), it gives:

- **where**: the file and function that handles the operation;
- **AD4M calls**: the client methods that the function calls
  (signatures are in [`src/port.ts`](src/port.ts), with file:line
  references into the ad4m repo);
- **verdict**: the fit verdict from [GAPS.md](GAPS.md#the-map).
  **fits** means 1:1. **awkward** means it works, with a caveat.
  **missing** means the adapter refuses it. **n/a** means the spec
  operation is design only and has no code anywhere.

The plan is that AD4M will speak the spec natively and this adapter
will go away. Read each row as a work item: the AD4M calls in the row
are what the executor does today, and the verdict says how far that is
from the spec. The list at the end collects the changes.

Two scopes implement the spec:

| scope | file | built over |
|---|---|---|
| home scope (AGENT receptor) | `src/home.ts` `createAd4mHome` | `agent`, `perspectives`, `neighbourhoods`, `expression` ports |
| perspective scope (PERSPECTIVE receptor) | `src/scope.ts` `createAd4mScope` | one `Ad4mPerspectivePort` (a `PerspectiveProxy`) + optional neighbourhood / expression ports |

Both scopes enter through `send(signal)`, which checks AUTHOR and
dispatches by the signal symbol to an `on<Signal>` method.

## Files

| file | role |
|---|---|
| `scope.ts` | perspective scope: dispatch, ASK/LIVE, EMIT phases, flows, EXPECT, SIGNAL, RESOLVE, DESCRIBE |
| `home.ts` | home scope: `/ME`, `/SCOPE`, `/PROFILE`, CREATE/PUBLISH/JOIN/LEAVE, PROFILE edits |
| `query.ts` | pure: pattern + ENVELOPE → `{className(s), ModelQueryJson}` (`patternToModelQuery`) |
| `rows.ts` | pure: `modelQuery` instances + `__links` → MATCH trees (`rowsToMatches`) |
| `emit.ts` | pure: EMIT op trees → `MutateOp[]` + shape installs + flow ops (`emitToOps`) |
| `shapes.ts` | pure: SHAPE def ↔ `ShapeJson`, literal codec, `ShapeCatalog`, ORDERED relations |
| `flowmap.ts` | pure: FLOW def ↔ SHACLFlow links, RUN row → derived RUN tree |
| `flowguards.ts` | pure: REQUIRES / FROM_ROLE pattern → flow `ModelQuery`; stored-flow readers |
| `candidates.ts` | client-side matching for derived trees (RUN, home instances) |
| `capabilities.ts` | the hand-written CAPABILITIES subtree of DESCRIBE |
| `errors.ts` | executor errors → REFUSAL kinds; `mutateRetrying` |
| `expressions.ts` | RESOLVE payload codec (tree ↔ expression content) |
| `port.ts` | the narrow interface: only the AD4M client methods that the adapter calls |

## 0 · Shared base

| spec | where | AD4M calls | verdict |
|---|---|---|---|
| AUTHOR on a signal ≠ scope agent → `not-allowed` | `scope.ts` / `home.ts` `send` | none (checked by the client) | fits: the executor signs only as its own agent |
| REFUSAL from an executor error | `errors.ts` `errorKind`, `errorMessage`; `home.ts` `homeErrorKind` | the thrown `data.kind` | fits |
| Provenance on answers | `rows.ts` `fieldNode` (per-link author, time, proof) | `modelQuery` with `query.links` → `__links` | fits ([per-field provenance](GAPS.md#per-field-provenance-in-query-results)) |
| SCOPE address check | `scope.ts` `checkScope` | `perspective.uuid` → `perspective://<uuid>` | awkward: no naming rule for scope vs perspective vs neighbourhood addresses |
| Second agent (`as(agent)`) | `scope.ts` `as`, `refuseScope` | none: the caller's `viewFor` gives a second connection | fits when `viewFor` is wired, otherwise every signal is refused `not-allowed` |

## 1 · AGENT

| spec (API.md) | where | AD4M calls | verdict |
|---|---|---|---|
| 1.1 `ASK /ME` | `home.ts` `onAsk` → `candidates('ME')` → `me` | `agent.me()` | fits (only `AGENT`, no keys) |
| 1.2 `/SESSION` | none | none | n/a |
| 1.3 `ASK /SCOPE(…)` | `home.ts` `candidates('SCOPE')` → `askCandidates` | `perspectives.all()`; `neighbourhoods.otherAgents(uuid)` for MEMBER (only when the pattern names it) | awkward ([home](GAPS.md#signal--resolve--home-in-prose)) |
| 1.3 `ASK /SCOPE, LIVE` | `home.ts` `onAsk` + `refreshLive` | none: re-answers after this home's own EMITs | awkward: no executor subscription for perspective-list changes |
| 1.3 `EMIT CREATE(SCOPE(NAME, LOCAL))` | `home.ts` `homeOp` (`CREATE`) | `perspectives.add(name)` | fits |
| 1.3 `EMIT CREATE(SCOPE(NAME))` (shared) | `home.ts` `homeOp` → `publish` | `perspectives.add` + `linkLanguageFor(name, template)` (or the fixed `linkLanguage`) + `neighbourhoods.publishFromPerspective` | awkward: the link-language choice is host wiring |
| 1.3 `EMIT PUBLISH(ADDRESS, ?LANGUAGE)` | `home.ts` `homeOp` (`PUBLISH`) → `handleFor`, `publish` | `perspectives.all`, `neighbourhoods.publishFromPerspective` | awkward (as above) |
| 1.3 `EMIT JOIN(ADDRESS)` | `home.ts` `homeOp` (`JOIN`) → `handleFor` | `perspectives.all` (already joined?), `neighbourhoods.joinFromUrl(url)` | fits |
| 1.3 `EMIT LEAVE(ADDRESS)` | `home.ts` `homeOp` (`LEAVE`) → `handleFor` | `perspectives.remove(uuid)` | fits |
| 1.4 `ASK /PROFILE(AGENT=…)` | `home.ts` `profileCandidates` | `agent.me()` (own) or `agent.byDID(did)` (other); public perspective links → `ENTRY(SOURCE, KEY, VALUE)` | awkward: the profile is asked through the home scope, not at the agent's public scope |
| 1.4 `EMIT PROFILE(+ENTRY)` | `home.ts` `homeOp` (`PROFILE`) | `agent.me()` (current links) + `agent.mutatePublicPerspective({additions, removals})`; older hosts: `agent.updatePublicPerspective({links})` | awkward: `ENTRY` is AD4M's link triple |
| 1.5 Direct message | none | none (`SIGNAL TAG "dm"` in a perspective is the stand-in) | n/a |
| 1.6 Identity, bots, grants | none | none | n/a |
| home `DESCRIBE` | `home.ts` `onDescribe` | none: fixed symbol table + `capabilitiesTree({home:true})` | fits |
| home `CANCEL` | `home.ts` `onCancel` | none | fits |

## 2 · LANGUAGE

| spec (API.md) | where | AD4M calls | verdict |
|---|---|---|---|
| 2.1 `RESOLVE(GET <address>)` | `scope.ts` `onResolve`; `home.ts` `onResolve`; `expressions.ts` `expressionTree` | `expression.get(url)` | fits |
| 2.1 `RESOLVE(PUT(KIND, VALUE))` | `scope.ts` `onResolve`; `expressions.ts` `expressionContent` | `expression.create(content, languageAddress)` | fits (`JSON "<text>"` is passed through as the language's own content) |
| 2.2 PROTOCOL / declared trees | none | none | n/a |
| 2.3 Carrier contract (`/SYNC_STATE`, `/REVISION`, `/PEER`) | none (`STATE` on `/SCOPE` is the only sync state shown) | `PerspectiveHandle.state` | n/a |
| 2.4 Mount (`STORED_BY`) | none | none | n/a |
| 2.5 Addresses, bootstrap | none (addresses pass through unchanged) | none | n/a |

## 3 · PERSPECTIVE

### 3.1 DESCRIBE

| spec | where | AD4M calls | verdict |
|---|---|---|---|
| `SYMBOL_TABLE`, `SHAPE`s | `scope.ts` `onDescribe` → `ensureShapes`, `shapes.ts` `shapeJsonToShapeDef` | `perspective.shapes()` | awkward: lossy for SDNA the adapter did not install |
| `FLOW`s | `scope.ts` `onDescribe` → `flowmap.ts` `linksToFlowTree` | `sdnaFlows()`, `getFlow(name).toLinks()` | awkward: REQUIRES / FROM_ROLE come back as ModelQuery JSON |
| `CAPABILITIES` | `capabilities.ts` `capabilitiesTree` | none (hand-written, truthful for this adapter) | fits |

### 3.2 ASK

| spec | where | AD4M calls | verdict |
|---|---|---|---|
| `ASK(PATTERN, ?ENVELOPE)` on shapes | `scope.ts` `onAsk` → `query.ts` `patternToModelQuery` → `answerKids` → `rows.ts` `rowsToMatches` | `modelQuery(className(s), queryJson)` | fits for the operators in the [map](GAPS.md#the-map) |
| field tests `=`, `{a,b}`, `!=`, `<`/`>`, `~` | `query.ts` `itemOut` | `where.F` ops | fits; string ranges are missing |
| bare `F` / `~(.*,F)` (presence) | `query.ts` `itemOut`, `presenceOps` | `{some:{}}` / `{none:{}}` (relations), `{contains:''}` (scalars) | awkward |
| `F | G`, `NOT`, nested `F/(…)` | `query.ts` `groupOut`, `mergeWhere` | `where.OR` / `NOT` / `{some: <inner>}` | fits |
| `{by:…}`, `{at…}` | `query.ts` `provOut` | `where.author`, `where.createdAt`, per-link `author` | fits; `level`, `by:role`, per-statement `at` are missing |
| captures `<c:F>`, `*<c:X>` | `query.ts` (capture plan) → `rows.ts` `captureNode` | `query.links` → `__links` rows | fits; `*<c:X>` is awkward |
| ENVELOPE ORDER / LIMIT / OFFSET / COUNT / FOR | `query.ts` `parseEnv` | `order`, `limit`, `offset`, `count`; FOR is clipped on the client | awkward (`updated` sort key) |
| ORDERED relation read | `scope.ts` `orderInstance`, `shapes.ts` `applyOrder` | the hidden `<rel>__order` property | awkward: not the executor's linked-list ordering |
| `#`, `!F`, `*`/`+`/`?`, `%`, `//` | `query.ts` refuses `not-supported` | none | missing |
| `/RUN(…)` | `scope.ts` `onRunAsk` → `runMatches` → `runCandidates` → `candidates.ts` `askCandidates` | `modelQuery('FlowInstance')`, `modelQuery('FlowTransitionProposal')`, `sdnaFlows`, `getFlow`, `flowStates(ids)` | awkward: the RUN tree is derived on the client |
| `OPEN_TRANSITION`, `MAY_ACCEPT` | `scope.ts` `openTransitions`, `mayAcceptRole` | `modelQuery` with the stored `fromRole` ModelQuery | fits |

### 3.3 LIVE and CANCEL

| spec | where | AD4M calls | verdict |
|---|---|---|---|
| `ASK(…, LIVE)` | `scope.ts` `onAsk` (LIVE branch) → `listenUpdates`, `registerLive` | `client.subscribe(uuid, {className, queryJson})`, `client.onQueryUpdate` | fits ([live answers](GAPS.md#live-answers-full-vs-delta)) |
| pushed re-answers | `scope.ts` `onUpdate` → `enqueue` → `applyUpdate` / `resync` → `pushKids` | `{result}` replace, `{ids, upsert}` merge, `client.resyncSubscription` on a gap or `lagged` | fits |
| LIVE `/RUN` | `scope.ts` `onRunAsk` (LIVE branch) | `client.subscribe` on both flow classes; re-derived on every commit | fits (noisy) |
| `CANCEL(HANDLE)` | `scope.ts` `onCancel` | `client.disposeQuerySubscription(uuid, subscriptionId)` | fits |

### 3.4 ASK additions not built

`QUERY(KIND, TEXT)` has no code. `client.subscribe` accepts `{sparql}`,
so an adapter could send SPARQL. Verdict: n/a.

### 3.5 EMIT: instance operations and BATCH

`scope.ts` `onEmit` runs in phases: `splitEmitChildren` → EXPECT checks
→ `emit.ts` `emitToOps` (translates everything before anything is
written) → `installShapes` → `installFlow` → one `mutate` → the other
flow ops → RECEIPT ids in op order.

| spec | where | AD4M calls | verdict |
|---|---|---|---|
| `CREATE(SHAPE "N", FIELDS…)` | `emit.ts` `createOp` → `createInstance` | `mutate([{op:'create', class, id?, values}])` | fits |
| `UPDATE(INSTANCE, SET/ADD/REMOVE)` | `emit.ts` `updateOp`; class via `scope.ts` `resolveClass` → `pickClass` | `subjectClassesOf([uri])`, `mutate([{op:'update', …}])` | fits; `REMOVE F=v` on a scalar is missing |
| `DELETE(INSTANCE)` | `emit.ts` `deleteOp`; `resolveClass` | `subjectClassesOf`, `mutate([{op:'delete'}])` | awkward: class membership is not exclusive |
| ORDERED relation write | `emit.ts` (`readOrder` callback → `scope.ts` `readOrder`) | `modelQuery(where id)` to read the stored order, then `set` of `<rel>__order` | awkward |
| `BATCH` / several bare ops | `scope.ts` `splitEmitChildren`; one op list | one `mutate` (wrapped in `errors.ts` `mutateRetrying` for `concurrentWrite`) | awkward: flow ops in the batch are not atomic with the `mutate` |
| second author on the same field | none (the executor replaces the value) | `mutate` `set`/`add` | missing (`COEXISTING_VALUES`) |

### 3.6 EXPECT

| spec | where | AD4M calls | verdict |
|---|---|---|---|
| `EXPECT(PATTERN, HASH)` | `scope.ts` `checkExpect` | `modelQuery` (or the `/RUN` derivation), hash on the client | awkward: a pre-check, not a conditional write ([EXPECT](GAPS.md#expect)) |
| `EXPECT(HANDLE, HASH)` | `scope.ts` `checkExpect` → `runLive` | `modelQuery` again with the live ask's query | awkward (same reason) |

### 3.7 Shapes

| spec | where | AD4M calls | verdict |
|---|---|---|---|
| `CREATE(SHAPE(NAME, …))` | `emit.ts` (install) → `shapes.ts` `shapeDefToShapeJson` → `scope.ts` `installShapes` | `registerShapes([shape])` | awkward: not part of the `mutate` batch; the `<NAME>__<class>Shape` URI rule |
| `READ` / `WRITABLE_BY` | kept on the installed def only (`ShapeCatalog.addDef`) | none | awkward: no `ShapeJson` slot, and no scope applies them |
| `STORED_BY` | none | none | n/a |

### 3.8 Flows

| spec | where | AD4M calls | verdict |
|---|---|---|---|
| `CREATE(FLOW(…))` | `scope.ts` `installFlow` → `flowguards.ts` `patternToFlowQuery` → `flowmap.ts` `transitionActionsToAd4m`, `flowDefToFlow` | `sdnaFlows()` (duplicate check), `addFlow(name, SHACLFlow)` | awkward: REQUIRES / FROM_ROLE translation is one-way |
| `ACTIONS` | `flowmap.ts` `transitionActionsToAd4m` | stored in `ad4m://transitionActions` | awkward: nothing runs them (`EXECUTED_ACTIONS` is not claimed) |
| `CREATE(RUN(FLOW, INSTANCE))` | `scope.ts` `createRun` | `getFlow`, `subjectClassesOf`, `modelQuery('FlowInstance', where)` (dedupe), `mutate([{op:'create', class:'FlowInstance'}])` | awkward: the dedupe is on the client |
| `PROPOSE(RUN, TO_STATE, ?RATIONALE, ?OUTPUTS)` | `scope.ts` `flowPropose` → `flowOfRun` | `subjectClassesOf` (run and outputs), `modelQuery`, `getFlow`, `proposeFlowTransition` | fits |
| `ACCEPT(PROPOSAL)` / `REJECT(PROPOSAL)` | `scope.ts` `flowOp` | `acceptFlowProposal` / `rejectFlowProposal` | fits |
| `ASK /RUN(…)` | see 3.2 | | awkward |

See [Flows, in prose](GAPS.md#flows-in-prose).

### 3.9 SIGNAL

| spec | where | AD4M calls | verdict |
|---|---|---|---|
| `SIGNAL(TAG, ?TO, PAYLOAD)` | `scope.ts` `onSignal` | `neighbourhood.sendSignalU(to, links)` / `sendBroadcastU(links)`; the payload is one JSON literal on `ad4m://signal/<tag>` | awkward: AD4M has no tree type for signals |
| receiving (`on('signal:<tag>')`) | `scope.ts` `on` → `ensureSignalHandler` | `neighbourhood.addSignalHandler` | awkward (as above) |

### 3.10 Views

No code. `viewFor` (second-agent wiring) is a different idea. Verdict: n/a.

## What AD4M would need to speak this natively

These are the changes that would let the executor answer spec signals
itself, so that this adapter is no longer needed. Each item comes from
an **awkward** or **missing** row above.

1. **Tree-in, tree-out entry point.** The executor takes ASK / EMIT /
   DESCRIBE / CANCEL / SIGNAL / RESOLVE trees and answers MATCHES /
   RECEIPT / DESCRIPTION / REFUSAL. This replaces `scope.ts` `send`
   and every `on<Signal>` method.
2. **Semtrex patterns in the query engine.** The executor compiles
   patterns itself (today `query.ts` maps a subset onto ModelQuery).
   Needed: repetition `*`/`+`/`?`, walks `%`, descend `//`, `!F`,
   `#` counts, string ranges, and value tests inside nested groups.
3. **Provenance clauses in queries**: per-statement `at`, `level`,
   `by:role`, `by:<cap>`, next to the per-link `author` that works today.
4. **Per-author values (`COEXISTING_VALUES`).** A `set`/`add` on a
   single-valued field replaces only the writer's own statement, not
   every author's.
5. **Conditional writes.** EXPECT as part of the transaction (compare
   the answer hash and write, atomically), not a pre-check.
6. **One transaction for everything an EMIT does**: shape installs,
   flow installs, instance ops and flow moves (propose, accept,
   reject, run start) in one atomic batch.
7. **Exclusive or declared class membership**, so UPDATE / DELETE /
   CREATE RUN do not have to guess the most specific class with
   `subjectClassesOf`.
8. **ORDERED relations as a store feature**, with whole-list `set`
   keeping the given order. This replaces the `<rel>__order` property.
9. **Shapes that keep the spec def**: a slot for `READ` /
   `WRITABLE_BY` (and their enforcement), no lossy SHAPE ↔ SHACL round
   trip, and a shape URI rule that does not need the `NAME__` prefix.
10. **Flows in spec form**: store REQUIRES / FROM_ROLE as patterns (two-way),
    run transition `ACTIONS` (`EXECUTED_ACTIONS`), answer `/RUN(…)`
    natively (state, proposals, open transitions), and start runs
    idempotently on the executor (no client-side dedupe).
11. **Live answers per signal**: subscriptions that carry spec
    MATCHES (or a defined delta), plus a live source for the
    perspective list (`/SCOPE, LIVE`) and run changes per run.
12. **Signals that carry trees**, and a received-signal provenance
    with a proof (today `U` sends are unsigned).
13. **Addresses**: one naming rule for scope, perspective and
    neighbourhood addresses (`<language>:<rest>`, API.md 2.5).
14. **Home scope natively**: `/ME` with keys, `/SESSION`, the profile
    as the agent's public scope, direct messages (1.5), grants (1.6).
15. **Multi-agent signing**: one executor connection signs for more
    than one agent, or the spec's `as(agent)` is mapped to a defined
    host mechanism.
