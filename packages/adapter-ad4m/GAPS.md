# GAPS — spec ↔ AD4M client, what fits and what does not

Read against ad4m `origin/dev` @ `942b05b88c02dd48354da4369a1607c9ef3155b4`
(core/src/perspectives/PerspectiveProxy.ts, PerspectiveClient.ts,
rust-executor/src/perspectives/{instances,model_query}).

Verdicts: **fits** — maps 1:1, honest conformance. **awkward** — works,
with a semantic or atomicity caveat a user should know. **missing** —
refused `not-supported`/`not-allowed`; something must change on one side.

## The map

| spec feature | AD4M today | verdict | what would have to change |
|---|---|---|---|
| ASK `/SHAPE` | `modelQuery(className, queryJson)` | fits | — |
| `A|B` union at root (bare) | `className: string[]` → `class_names` wire | fits | — |
| `F=v` / `F={a,b}` / `F!=v` | `where.F` eq / array (IN) / `{not}` | fits | — |
| bare `F` (child present) | relation: `{some:{}}`; scalar: `{contains:''}` | awkward | `some` compiles for relations only (sparql_builder relation arm; the operator arm declines it and the fallback fails closed) — on a scalar it returned silence, so scalars use `{contains:''}`: the value triple must exist and `CONTAINS(v,'')` holds for any value (post-filter fails closed on absent `Null`) |
| `~(.*,F)` (child absent) | relation: `{none:{}}`; scalar: `not` of the presence op | awkward | same scalar/relation split as bare `F` |
| `F | G` at field level | `where.OR` | fits | — |
| `F/(<inner>)` on a relation | `{some: <inner where>}` — inner keys resolve on the **target** class | fits | executor resolves inner names against the linked instance's shape; adapter needs the target shape registered or it cannot check field names (it refuses only when it can see the field is wrong — GAPS note below) |
| `F{by:$self}` / `F{by:"did"}` | per-link `author` inside the field's ops | fits | — |
| `/SHAPE{by:did}` | `where.author` (instance author = earliest link) | fits | — |
| `/SHAPE{at<"T"}` | `where.createdAt` `{op: epoch-ms}` — the RFC 3339 timestamp parsed to a number | fits | `to_f64` reaches the hydrated ISO string; the compiled numeric arm (xsd:double) would not — the numeric operand keeps the where on the post-filter path. A malformed `at` refuses `invalid` |
| `<c:F>` capture | `query.links=[f]` → `__links.f[]` rows → capture children w/ per-link author+timestamp+proof | fits | — |
| `<c:(A\|B)>` union capture | `links` per prop + `where.OR` | fits | — |
| `*<c:X>` star-capture | `links` + no where (capture only) | awkward | the idiom is normalized `(<c:X>\|.)*` then special-cased; general repetition is missing |
| ORDER/LIMIT/OFFSET/COUNT | `order:[[key,dir]]`, `limit`, `offset`, `count` | awkward | `created`/`updated` keys map to `createdAt`/`updatedAt`; capture names map through the capture plan. `updated` specifically: a lone `updatedAt` key is pushable and the store sorts it by `MIN(?timestamp)` — the EARLIEST statement — so the adapter emits `[updatedAt, id ASC]`, making the order non-pushable and getting hydrated-row sort where `updatedAt` is the LATEST time (model_query/query.rs `order_fully_pushable` vs `sort_instances`) |
| LIVE ask | `client.subscribe` → `Subscribed{result}` + `onQueryUpdate` | fits | the listener goes up before `subscribe` (mid-flight updates buffer per subscriptionId); updates apply serialised per ask; the answer is built from the update's own payload — `{result}` replaces the mirror, `{ids,upsert}` merges into it, a gap or an unknown id resyncs — see below |
| CANCEL | `disposeQuerySubscription`; `resyncSubscription` after `lagged` | fits | — |
| EMIT CREATE instance | `mutate {op:create, class, id?, values}` | fits | `values` keyed by field name, raw scalars (executor encodes `literal:`) |
| EMIT UPDATE SET/ADD/REMOVE | `{op:update, set/add/remove}`, order set→remove→add | fits | spec order is set→add→remove per UPDATE — AD4M's canonical order differs; fields are independent so the observable result agrees |
| SHAPE NAME vs class name | `node_shape_uri` `<ns><NAME>__<class>Shape`, relation `target_class_name` = target's class name | awkward | the executor names a class by its target class's local name (`we://root` → `root`) and refuses a shape URI that does not end with `<class>Shape`; the adapter puts the spec NAME in front of `__` and reads it back on DESCRIBE. The fake enforces the suffix rule |
| RELATION `ORDERED` | a hidden single-valued string property `<rel>__order` (predicate `<rel path>__order`) holding the member list as JSON | awkward | written on every create/UPDATE that touches the relation (whole-list `set` = its own order; ADD appends, REMOVE drops, over the stored order read first) and applied to hydrated values and `__links` rows on every answer; members it does not name follow in timestamp order. Last writer wins on concurrent edits. Not the executor's CRDT `ordering: linkedList`: on `d75a44e82`, a `mutate` `set` of a whole list keeps the members' old relative order (`[k3,k1,k2]` set to `[k2,k9,k1]` reads `[k1,k2,k9]`), and a remove+add in one update reorders the adds — an AD4M follow-up. Without `ORDERED`, members come back in link-timestamp order and same-op members have no defined order (the fake sorts such ties by target) |
| EMIT DELETE | `{op:delete}` + `subjectClassesOf` to resolve the class | awkward | membership is structural and NOT exclusive — the pick refuses `invalid` when the top two classes tie on required-triple count (alphabetical order is not a preference) or the specificity cannot be reproduced locally; same pick on UPDATE/CREATE RUN/PROPOSE |
| EMIT BATCH | one `mutate` call — validated then committed atomically | awkward | the ops inside one `mutate` are atomic, but flow calls are NOT part of it: a batch carrying `CREATE RUN`/`PROPOSE`/`ACCEPT` does the `mutate` first and the flow calls after — a failure between them leaves the instance ops committed. Nothing on either side makes them one transaction |
| EMIT CREATE SHAPE | `registerShapes([shape])` | awkward | not inside the mutate batch — see below |
| EXPECT (PATTERN/HANDLE+HASH) | nothing: pre-check + separate mutate | awkward | see EXPECT below |
| RECEIPT ids | `mutate.ids` — one id per op, in order | fits | — |
| `SET F` (clear) | `set.F=null` | fits | — |
| `REMOVE F=v` on a **scalar** | refused `not-supported UPDATE/REMOVE` | missing | `remove` items are collections-only at the executor (`collection_targets` errors on scalars) and no conditional scalar delete exists — previously the adapter emitted `set.F=null` which cleared whatever was there, v-or-not. Plain `REMOVE F` still clears the field |
| `REMOVE F` (whole field) | `set.F=null` / `[]` | fits | — |
| scalar `ADD F=v` | `set.F=v` (no add slot on a non-collection) | fits | — |
| coexisting values: SET/ADD by a second author on the same field | `set`/`add` on a scalar clobbers **every** author's link on that predicate; on a collection `add` appends but `set` still wipes | missing | spec 8.17: "single" means one value *per author* — per-author statements need new executor semantics (the open question for Josh in 9.3). Vectors 56–57 need `COEXISTING_VALUES`, which this adapter does not claim |
| `READ` / `WRITABLE_BY` on a PROPERTY | stored on the spec def; `DESCRIBE` echoes them | awkward | no `ShapeJson` slot — they live only on the def the adapter kept at install (a shape found via `shapes()` cannot report them); and no scope applies them: draft 8.17 defines semantics but no read-through signal form (NOTES §19) |
| `!F` symbol negation | no "predicate ≠ p" condition | missing | spec could drop `!`, or the executor gains a `notSome` op |
| `#` count tests | no count-aggregation in `where` | missing | projections (`$count`) exist on the query but not inside `where`; spec could allow a projection-backed form |
| `F~"s"` (contains, ignoring case) | `where.F = {contains:"s"}` — executor compares `to_lowercase` on both sides | fits | spec's `~` is a plain substring test, not a glob — the executor's `contains` is exactly it |
| `F<v`, `F>v`, `F<=`, `F>=` on a scalar, numeric operand | `where.F = {lt/lte/gt/gte: number}` | fits | the wire type is f64 — a non-numeric operand never deserializes to Ops (falls to SubClause, matches nothing), so the adapter refuses `not-supported` instead of shipping silence. String ranges need a spec-level decision or a new capability (`STRING_RANGES`, claimed by memory-scope — see vectors 34/34b) |
| any value test on a relation / `~` on a non-string | refused `not-supported` | missing | relations take only the quantifier ops; `~` is a string-substring test |
| `*`/`+`/`?` repetition (general) | nothing | missing | — |
| `%` walks | nothing in ModelQuery (SPARQL path could) | missing | `subscribe` accepts `{sparql}` — an adapter could ship SPARQL for walks at the cost of leaving the model layer |
| `//` descend-at-depth inside patterns | nothing | missing | — |
| provenance `level`, per-statement `at`, `by:role`, `by:<cap>` on fields | per-link `author` only; `level`/`at`-per-link nothing | missing | `__links` rows carry timestamps — a post-filter could do `at` per link, it just isn't pushed into the where |
| ENVELOPE `FOR <cap> (ORDER…, LIMIT, OFFSET)` (per-capture envelope) | `__links` rows are clipped adapter-side: `created`/`updated` order by link `timestamp` | fits | was wrongly described here as time travel — it is the per-capture envelope, and it lands on the rows the capture plan already asks for |
| 2nd+ ORDER key | `order` is a `Vec<(String,dir)>` — multi-key works executor-side | fits | maps to `query.order` entries in envelope order |
| EMIT CREATE FLOW | `addFlow(name, flow)` — the adapter writes `SHACLFlow.toLinks()` itself (`flowmap.ts`) | awkward | see "Flows" below — REQUIRES is a one-way translation; a state-less flow refuses `invalid FLOW` before the port call |
| EMIT CREATE RUN | `FlowInstance` instance (`ad4m://flow/flow_uri` + `ad4m://flow/base`) — `FlowInstance.start` semantics | awkward | idempotent per (flow, base): the adapter queries for an existing instance first (the executor's `start` does the same fold); two racing starts still double-mint — the dedupe window is client-side |
| EMIT PROPOSE | `proposeFlowTransition(run, toState, rationale?, outputs?)` | fits | receipt ID = `proposalUri`; `FlowRefusal` `data.kind` maps `no-instance`/`no-proposal`→`not-found`, the move refusals→`not-allowed`; a `TO_STATE` the flow never declares is `invalid` — the adapter pre-checks the stored def (only it can tell unknown-state from no-edge) |
| EMIT ACCEPT/REJECT | `acceptFlowProposal`/`rejectFlowProposal` | fits | REJECT deletes the proposal when the agent proposed, retracts its `acceptedBy` vote otherwise, `not-your-proposal` when neither — exactly the spec's semantics |
| ASK `/RUN(…)` | no query — run trees are derived | awkward | adapter folds `FlowInstance` rows + proposal `__links.acceptedBy` + `flowStates` into the spec's RUN tree and matches client-side (`candidates.ts`); state comes from `flowStates` (the executor's derived fold), never stored. A `flowStates` failure — or a run whose flow def is unreadable — is a REFUSAL `unavailable`, not an empty state. `__links.acceptedBy` rows are raw: a vote counts only when `proof.valid && (author == named || person == named)` — forged self-naming votes are filtered adapter-side |
| LIVE `/RUN` | subscribe on `FlowInstance` + `FlowTransitionProposal`, re-derive per commit | fits | any run or proposal commit re-answers every live run ask — noisier than a per-run channel but correct |
| FLOW guards: `REQUIRES` pattern | `ad4m://requires` holds `ModelQuery[]` JSON — `where.id = "$flow.base"` binds the run's instance | awkward | **one-way**: a semtrex pattern cannot be recovered from a ModelQuery — DESCRIBE hands the stored JSON back verbatim; patterns that have no ModelQuery form refuse `not-supported` |
| FLOW `CONSENSUS_RULE(N, ?FROM_ROLE)` | `ad4m://consensusRule` JSON `{n, fromRole?}` | awkward | FROM_ROLE maps to Shape 1 (`{className, didProperty, where?}`) — the pattern must carry exactly one `<name:FIELD>` capture naming the DID carrier; `$did`-templated Shape 2 has no spec spelling yet |
| TRANSITION `ACTIONS` | `ad4m://transitionActions` holds `AD4MAction[]` JSON | awkward | `ACTION(UPDATE(INSTANCE "this", SET/ADD/REMOVE …))` maps to `setSingleTarget`/`addLink`/`removeLink` with `source:"this"`; `CREATE`/`DELETE` and foreign instances have no AD4MAction form → `invalid FLOW/TRANSITION/ACTION*` at install. Nothing executes them — the executor stores the field but no code found that runs it — so vectors 58/59/62 gate on `EXECUTED_ACTIONS`, which this adapter does not claim |
| `OPEN_TRANSITION` on `/RUN` | derived client-side from the flow def + `flowStates` (the executor's `flow_actions` tool answers the same question) | fits | `MAY_ACCEPT` re-runs the target state's `fromRole` ModelQuery and checks the asker's DID — the row's `didProperty` prop must read back decoded |
| SIGNAL | `sendBroadcastU`/`sendSignalU` on a neighbourhood port; received via `addSignalHandler` | awkward | payloads are `PerspectiveUnsignedInput` link-sets: the payload tree travels as ONE JSON literal on `ad4m://signal/<tag>` — no native tree type. The executor delivers the links as link expressions (`{author, data: {…}}`); the handler reads both forms. Received provenance = `expr.author` + `via` the scope address, level hosted (unsigned `U` calls). A send before the neighbourhood's link language is installed fails (RPC 500 "no link language installed"), refused `invalid` |
| RESOLVE | `expression.get`/`expression.create` (dataset scope and home) | fits | a `JSON <text>` payload is handed to `expression.create` as the language's own content (a file-storage language reads `{data_base64, name, file_type}`), any other tree as its JSON; GET gives a stored tree back, or the content on a `JSON` node. The fake hosts the `mem` language only |
| HOME scope | `agent.me`/`byDID`/`mutatePublicPerspective` + `perspectives.all`/`add`/`remove` + `neighbourhoods.joinFromUrl`/`publishFromPerspective`/`otherAgents` + `expression` | awkward | `/SCOPE` = every perspective: `SCOPE(ADDRESS, LOCAL ad4m://perspective/<uuid>, ?SHARED, ?NAME, ?STATE, MEMBER…)`; `CREATE(SCOPE(NAME, LOCAL))` = `add`; `CREATE(SCOPE)` / `PUBLISH(ADDRESS, ?LANGUAGE)` = a link language from `linkLanguageFor(name, template)` (else the fixed `linkLanguage`) + `publishFromPerspective`; MEMBER = `otherAgents`, only when the pattern names it; `/PROFILE(AGENT=…)` = the public perspective as `ENTRY(SOURCE, KEY, VALUE)`; `EMIT PROFILE` = `mutatePublicPerspective` with the diff. LIVE `/SCOPE` only re-answers after this home's own EMITs |
| DESCRIBE SHAPES from existing SDNA | `shapes()` → shapeJsonToShapeDef | awkward | lossy: getters, `in` lists, transforms, conformance conditions, polymorphism have no spec spelling — dropped, not invented |
| DESCRIBE FLOWS | `sdnaFlows()` + `getFlow` → `toLinks()` → FLOW def tree | awkward | REQUIRES/FROM_ROLE surface as the stored ModelQuery JSON verbatim (the one-way guard translation above); non-empty `transitionActions` surface as the stored `AD4MAction[]` JSON on an `ACTIONS` node |
| AUTHOR ≠ scope agent | `not-allowed` client-side | fits | executor signs only as its own agent anyway |
| MULTI_AGENT (`by` steps) | `viewFor` wiring — one perspective+neighbourhood pair per agent (a second executor connection) | fits | claimed only when `viewFor` is provided; `as()` on an unwired scope returns a scope that refuses everything `not-allowed` |
| SCOPE check | `perspective.uuid` → `perspective://<uuid>` | awkward | spec scope addresses vs perspective uuids vs neighbourhood URLs: one `checkScope` string today; a real deployment needs a naming rule |

## Flows, in prose

A spec FLOW def becomes `SHACLFlow.toLinks()` verbatim — the adapter
builds the same link set the SDK's class would (`flowmap.ts`), so
`getFlow` reads it back as a flow. REQUIRES patterns and FROM_ROLE
patterns are translated into `ModelQuery` JSON at install; the state
URI stores them, not the pattern, so DESCRIBE can only hand back the
stored JSON — the mapping is one-way and documented as such.

A RUN is the hard-wired `FlowInstance` class (`ad4m://flow/flow_uri` +
`ad4m://flow/base`); the adapter mints it through `mutate` after a
dedupe `modelQuery` — `FlowInstance.start`'s own rule. PROPOSE goes to
`proposeFlowTransition` (receipt = `proposalUri`), ACCEPT/REJECT to the
matching calls; `data.kind` FlowRefusals map to spec refusal kinds
(`no-instance`/`no-proposal` → `not-found`, the move refusals →
`not-allowed`). Two spec checks have no FlowRefusal kind and are done
client-side before the call: a `TO_STATE` the def never declares →
`invalid EMIT/PROPOSE/TO_STATE`, and an INSTANCE with no class →
`not-found CREATE/RUN/INSTANCE`.

ASK `/RUN` derives trees adapter-side: `FlowInstance` rows + hydrated
`acceptedBy` link rows per proposal + `flowStates` for the folded
state, then `candidates.ts` matches (the same post-match pipeline the
memory scope runs). The RUN/proposal trees' provenance is the
instance/proposal author's — the proposer DID is what `PROPOSER` and the
proposal's `provenance.author` both report, matching the spec.

## SIGNAL / RESOLVE / home, in prose

SIGNAL needs a neighbourhood — the adapter takes a separate
`Ad4mNeighbourhoodPort` (absent → `not-supported`). The spec payload
tree has no wire type; it travels as one `literal:string:` JSON link on
`ad4m://signal/<tag>` inside the `PerspectiveUnsignedInput`, and
receivers get `author` + `via` with level hosted (the `U` calls carry
no proof — the spec says signals are hosted, not signed).

RESOLVE maps `GET`/`PUT` to `expression.get`/`expression.create` with
the tree JSON-serialized; the fake hosts the `mem` language only, which
is what the spec vectors exercise. `KIND` passes through as
`languageAddress` — unknown languages refuse `not-supported`.

The home scope (`createAd4mHome`) answers `/ME` from `agent.me()`,
`/SCOPE` from `perspectives.all()` (every perspective; LOCAL =
`ad4m://perspective/<uuid>` never changes, ADDRESS is the `sharedUrl`
once there is one), `/PROFILE(AGENT="did")` from `agent.me()`/`byDID`.
`CREATE(SCOPE(NAME, LOCAL))` is `perspectives.add`; `CREATE(SCOPE)` and
`PUBLISH(ADDRESS, ?LANGUAGE)` publish with a link language
`linkLanguageFor(name, template)` returns — on a real executor
`languages.applyTemplateAndPublish(template, {uid, name, …})`, so every
neighbourhood has its own network (one fixed `linkLanguage` would put
every neighbourhood on one). JOIN/LEAVE are `joinFromUrl`/
`perspectives.remove` and take either address. `EMIT PROFILE(ENTRY…)`
becomes `mutatePublicPerspective` with the diff against the published
links (`updatePublicPerspective` wants signed expressions). RESOLVE runs
on the expression client. LIVE `/SCOPE` re-evaluates after each mutating
EMIT — `perspective.all` is a mirror `Live` in the SDK but the port
exposes no update hook, so pushes arrive only for changes made *through*
this home.

Two executor behaviours the adapter absorbs: a `mutate` refused with
`concurrentWrite` (409: another write changed links a `set` replaced,
nothing written) is sent again, up to five times; and a fresh scope
loads the perspective's shapes once before any ASK parses (parallel asks
used to parse against an empty symbol table).

## The four you asked about, in prose

### EXPECT

The spec wants `EMIT(BATCH(EXPECT(PATTERN p, HASH h), …ops))` to commit iff
the answer to `p` still hashes to `h`. `mutate` is all-or-nothing over its
own ops but takes **no precondition**: the adapter queries `p`, hashes the
MATCHES, compares, then sends `mutate` — a second call that commits after
the check. Between them, another writer can land the very change EXPECT
was pinning. `ConcurrentWrite` exists on the executor but guards the
batch's own window, not the check→write window.

Fixes, either side:
- executor: a precondition op in `mutate` (`{op:'expect', query, hash}`)
  evaluated inside the commit, or
- spec: downgrade EXPECT to advisory for adapters that can only
  pre-check (truthfully declared as `EXPECT(ADVISORY)` in CAPABILITIES).

The adapter currently **does** run the pre-check (conformance vectors
pass), but that is exactly the fake being friendly: on a real executor
the guarantee is weaker than the spec's.

### Per-field provenance in query results

`modelQuery`'s `links: [..]` option (model_query/links.rs) returns
`__links[prop] = DecoratedLinkExpression[]` — author, timestamp, data,
proof (with the stored signature verdict), status — per link. That is
precisely what spec capture provenance wants, and `rows.ts` maps it 1:1.

Two caveats:
- `__links` is a **second read**, not the same snapshot as the hydrated
  row (links.rs header note). A link can be in the collection but not in
  `__links`, or the reverse. Capture provenance is therefore
  "approximately atomic" — fine for display, wrong for role-gating.
- The instance-level `author`/`timestamp`/`createdAt`/`updatedAt` on a row
  are computed across *all* links (earliest = author/createdAt, latest =
  updatedAt) — the spec's instance rule happens to be the same rule.

### Receipts and ids

`mutate` returns `{ids}` — one per op, in op order, the created id for a
create and the named id else (`returns:{kind:'rows'}` can also hand back
hydrated rows, unused here). Spec `RECEIPT(ID …)` wants ids of created
instances — a clean fit.

### Live answers (full vs delta)

`perspective.subscribe` replies with the first result embedded; updates
then arrive through `onQueryUpdate` as either a whole `result` or a diff
`{ids, upsert, totalCount, added?, removed?}`. The adapter keeps a
per-ask mirror (`LiveQuery.applyUpdate`'s shape): `{result}` replaces
it, `{ids, upsert}` merges into it, `{added, removed}` or a revision gap
resyncs through `resyncSubscription`, `QueryLagged` resyncs every ask.
Updates apply serialised per ask and the listener is installed before
`subscribe` — an update landing while subscribe is in flight is buffered
per subscriptionId and drained on register, so an early update is not
lost and a stale answer is never pushed after a newer one.

Also: live answers re-answer *by handle* only when content changes
(contentHash), like memory-scope — AD4M delivers an update per revision
even when the hydrated result is unchanged, so the hash check is what
satisfies `23-live-no-reanswer`.

### The instance rule

`instance.author`/`timestamp`/`createdAt` = earliest link's author/time,
`updatedAt` = latest — hydration.rs folds them across every link the
instance query read. Spec: instance provenance = the instance's statements'
provenance folded the same way. Equivalent for instances created by one
agent in one burst — which the vectors exercise. If an instance collects
links from several authors over time (a neighbourhood), "instance author"
is "author of its earliest link" — the same rule the spec states, with
the same edge cases.

## What the fake hides

`test/fake-perspective.ts` mimics the *surface* faithfully and — where
the reviewer caught it over-accepting — now **fails closed** the way
the executor does: the `WhereOps` serde shape decides Ops-vs-SubClause
(typed operands, unknown fields rejected), quantifiers are
relation-only, ranges take numbers only, `remove`/`add` are
collections-only, `subjectClassesOf` is structural (required triples,
most-specific-first), `flowStates` reports null for minted-but-unfired
runs and omits underivable entries, getter-decorated props
(`proposer`/`acceptedBy`) surface a value only when the link's proof
is valid and self-authored, and flow `PropertyCondition`s accept only
`equals`/`in`. Otherwise: per-class
store, the `where` subset (scalars, IN, `not`, comparisons, `contains`,
`author`, `some`/`none`, `OR`/`AND`/`NOT`, instance keys, and the
`PropertyCondition` ops a flow `ModelQuery` carries), `order`/`limit`/
`offset`/`count`, `links` → `__links`, atomic `mutate`, subscribe +
updates (full-result or `{ids, upsert}` diffs via `shared.diffUpdates`);
the flow calls run the executor's fold (proposals in creation
order fire when FROM_STATE is current, the target's REQUIRES
ModelQueries hold with `$flow.base` bound, and its consensusRule's
distinct-DID count is met through `didProperty`), `sendSignalU`/
`sendBroadcastU` deliver across a shared bus, `mem` expressions are
content-addressed. A `SharedFake` makes several fakes one
neighbourhood — the `by` vectors exercise exactly that.

It does NOT mimic: SPARQL compilation subtleties, real signatures,
neighbourhood sync, permissioning, `literal:` edge cases beyond the
encodings the adapter emits, timing (updates are synchronous microtasks),
InstanceError coverage (the fake throws the kinds the adapter maps but
not every variant the executor can raise), `mutate`'s `batch`/cursor
options, or the engine's evidence/outputs machinery (rationale is
stored; `evidence`/`outputs_hash`/`nonce` are minted but never checked).
Passing the conformance suite here proves the translation layer and
nothing more.
