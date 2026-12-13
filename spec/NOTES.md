# NOTES — decisions taken while implementing the working draft

`spec/draft/` is a design draft ("the tree and pattern notation is
mine and no parser has read it yet"). This file lists every place the
reference implementation (`packages/*`) had to choose a reading, plus
limits found in `ceptr-js` (branch `agent-centric`). Nothing in
`spec/draft/` was edited.

## Readings chosen (please check)

1. **`SCOPE` child is optional.** ASK/DESCRIBE may carry
   `SCOPE <address>`; when present it must equal the scope's own
   address, else `REFUSAL invalid / SCOPE`. When absent the signal
   addresses the scope it was sent to. Chosen so simple clients never
   need to know the address.

2. **Who is allowed to write.** The memory scope hosts one agent's
   statements. Any signal whose root carries
   `provenance.author` ≠ the scope's agent → `REFUSAL not-allowed /
   AUTHOR`. Signals with no root provenance are treated as emitted by
   the scope's own agent (in-process reference implementation; real
   transports authenticate out of band).

3. **Instance root & field statements.** `EMIT CREATE(SHAPE "Task",
   TITLE "x", …)` produces a stored tree whose *root* symbol is the
   upper-cased shape name (`TASK`) and whose children are the field
   statements, each with provenance `{author, time}`. The `SHAPE`
   statement itself is not stored as a child — the shape is the root
   symbol. `SHAPE` inside a `MATCH` carries the human shape name
   (`"Task"`).

4. **`created`/`updated` order keys.** From the instance rule (draft
   8.17): `created` = time of the create statement, `updated` = latest
   statement time in the tree (updates bump it). ORDER KEY may also be
   any capture name; it sorts on the capture's first node value.
   Instances missing the key sort last either direction; ties keep
   insertion order.

5. **Default order is insertion order.** With no ORDER, matches come
   back in instance insertion order (needed for deterministic vectors).

6. **`COUNT` placement.** `TOTAL <n>` is the first child of `MATCHES`
   (before `MATCH` children; after `HANDLE` when live), mirroring the
   spec's example answer.

7. **`EXPECT(HANDLE h, HASH x)`** compares `x` to the hash of the
   *content* of that live ask's last answer — content = all children
   except the `HANDLE` channel marker itself, so the handle id does
   not leak into the compared state.

8. **Answer hashing** (`HASH`): FNV-1a-32 over a canonical S-expression:
   `SYMBOL=<json-value>(child…)` plus a `@<json author,time,via,proof>`
   suffix when provenance is present. Implemented once in
   `packages/core/src/tree.ts` (`answerHash`); documented so other
   languages can replicate it. It is a coordination hash, not
   cryptographic.

9. **Live re-answers are pushed as full `MATCHES`** (`HANDLE` +
   current matches), not diffs — the spec says "the live answer must
   equal the read-once answer". A change is detected by hashing the
   content after every committed EMIT; identical content → nothing
   sent (vector `live-no-reanswer`).

10. **`BATCH` is all-or-nothing** over `CREATE | UPDATE | DELETE |
    EXPECT` children in order; the first refusal aborts the batch and
    nothing is applied. An `EMIT` may also carry several bare ops —
    they run under the same all-or-nothing rule as a `BATCH`. `EXPECT`
    nodes are collected first and evaluated against pre-EMIT state:
    "the batch fails if that earlier answer has moved".

11. **`CANCEL`** takes `HANDLE` and removes the live ask → `RECEIPT
    HANDLE`. Cancelling an unknown handle → `REFUSAL invalid /
    CANCEL/HANDLE`. (Spec: "stops a live ASK or one in flight" —
    in-flight cancellation is not meaningful in this in-process
    scope.)

12. **Validation.** Unknown shape → `invalid CREATE/SHAPE`; unknown
    field symbol → `invalid CREATE/<SYMBOL>` (resp. `UPDATE/…`);
    missing required field on create or removing a required field on
    update → `invalid CREATE/<FIELD>` / `UPDATE/<FIELD>`. Relation
    fields accept any string value (addresses are opaque to the
    scope).

13. **Shape install = `EMIT CREATE(SHAPE …)`.** `CREATE` with a
    `SHAPE` child whose `children` (not `value`) hold NAME/PROPERTY/
    RELATION installs a shape; `CREATE` with `SHAPE "Name"` in `value`
    position creates an instance. SHAPE definitions are also validated
    (need a NAME; PROPERTY needs NAME+TYPE, RELATION needs NAME+SHAPE,
    a `READ` child must name a known rule, `WRITABLE_BY` a provenance
    clause string). Re-installing an already-installed shape name →
    `already-exists CREATE/SHAPE` rather than silently replacing a
    schema under live instances.

14. **REFUSAL shape.** `REFUSAL(KIND k, WHAT "path", MESSAGE "…")`.
    `WHAT` uses `/`-joined symbol paths (`EMIT/PROPOSE`,
    `ENVELOPE/FOR`, `PATTERN/~`, `CREATE/BADFIELD`). MESSAGE is free
    text for humans; vectors match on KIND/WHAT only. KIND is one of
    `not-supported` (spec names it, this scope does not run it),
    `not-allowed` (policy), `invalid` (malformed), `not-found` (the
    thing addressed is absent — UPDATE/DELETE of a missing instance),
    `already-exists` (idempotent create that would overwrite — shape
    re-install, duplicate `ID`), `unavailable`/`timeout` (the backing
    service could not be reached / did not answer — transport-level
    kinds; the in-process scope never produces them itself).

15. **`not-supported` set** for this scope: `EMIT` ops `GRANT`,
    `REVOKE`, `RETRACT`, `JOIN`, `LEAVE`, `PUBLISH` (the home scope's
    verbs); RESOLVE languages other than `mem`; pattern `#` count
    captures and value tests *inside nested groups*
    (`COMMENTS/(BODY~"x")` — the test would apply to the linked
    instance, not this one). Anything else unknown under a known signal
    → `invalid` (it is malformed, not unimplemented).

16. **Addresses.** `mem://<n>` sequential. `CREATE` may carry
    `ID <addr>` to pin the address.

17. **Provenance levels.** The scope stamps `{author, time}` on field
    statements (level `UNSIGNED`, advertised in CAPABILITIES).
    `provenance.proof` is preserved if a statement arrives with it,
    never created.

18. **Coexisting values (instance rule 1).** Statements of one field
    by different authors coexist — "single" means one value *per
    author*. `UPDATE SET` replaces only the emitter's own statements
    of the field; `UPDATE REMOVE` removes only the emitter's own
    matching statements — no peer can delete another's voice. The
    capability is advertised as `COEXISTING_VALUES`; vectors 56–57
    (the draft's café Place) pin it. The AD4M adapter cannot do this:
    a scalar `set`/`add` clobbers every author's link on the
    predicate (draft 9.3, the open question for Josh).

19. **`READ`/`WRITABLE_BY` are stored and described, not applied.**
    A PROPERTY may carry `READ latest|creator|mine|all|agreement`
    (with `N`/`FROM_ROLE` for `agreement`) and `WRITABLE_BY <clause>`;
    both validate, live on the installed def, and come back through
    `DESCRIBE → SOCIAL_DNA` (vector 55). The draft defines their
    semantics (8.17) but no signal-level "read through the shape"
    form — there is no envelope, no ASK child, and no answer shape to
    pin — so no scope applies them and `WRITABLE_BY` is not enforced.
    A pattern still goes below the rule: `RATING{by:$self}` works
    (vector 57). Decision: wait for the draft to pin the form before
    implementing the read-through.

## Pattern language surface

The spec's notation is loose (`/TASK(...)`, `*<c:COMMENT>`,
`STATUS={a,b}`). The binding normalises:

- `LABEL(` after a label → `LABEL/(` (descend)
- `*<name:X>` → `(<name:X>|.)*` — "capture every X child into `name`"
- `{…}` after a node is a provenance clause — passed through; a bare
  `={a,b}` / `!{a,b}` is a semtrex value/symbol set — passed through.

### Value tests (`F~"s"`, `F<v`, `F<=v`, `F>v`, `F>=v`)

ceptr-js has no value-test operators, so the binding splits them out
of the pattern's TOP-LEVEL children group before parsing and hands
them to the scope as `{field, op, value}` (`splitValueTests`); each
stripped element becomes `.*` in the semtrex. A instance matches when
the stripped semtrex matches AND every test holds on one of its
children (`valueTest`):

- `F~"s"` is a substring test, **case-insensitive** — chosen to match
  the AD4M executor's `contains` (`filtering.rs` lowercases both
  sides). Strings only.
- `F<v` `F<=v` `F>v` `F>=v` compare numbers numerically, strings
  lexicographically; any other pairing does not match.

A test inside a *nested* group (`COMMENTS/(BODY~"x")`) is a different
question — it predicates the linked instance — and stays
`not-supported PATTERN/~|>|<`. The AD4M adapter maps the same tests to
`where.F = {contains|lt|lte|gt|gte}`.

### Envelope: several ORDER keys and `FOR`

ORDER may repeat; keys apply in order, earlier key breaking later
ties (SQL-style). `FOR <capture> (ORDER…, LIMIT n, OFFSET m)` is the
per-capture envelope: it orders/limits the *statement children* of one
named capture — `created`/`updated` order them by statement
provenance time, equal times keep insertion order (descending
reverses it, matching the instance-rule ORDER). It is **not** time
travel. FOR on a name the pattern does not capture → `invalid
ENVELOPE/FOR`. Capabilities advertise `MULTI_ORDER` and
`PER_CAPTURE` (the earlier `ORDER_KEYS 1` marker is gone — a cap does
not need a count).

### IRI bindings and the instance root value

Two small additions landed while wiring a second consumer (the We
backend) that needs real vocabulary URIs, not `spec://` minted ones:

- **`CLASS` / `PREDICATE` children** (spec 5.1): `SHAPE(…, CLASS <iri>)`
  binds the instance's class IRI; `PREDICATE <iri>` on a PROPERTY or
  RELATION binds the statement predicate. Both optional — absent, the
  minting rule applies. DESCRIBE returns them, so foreign defs keep
  their bindings when read back. Vector `64-iri-bindings` exercises
  install + readback on both implementations; the adapter maps them to
  `target_class` / `path` in `ShapeJson` (and emits them on
  `shapeJsonToShapeDef` so discovered shapes describe honestly).
- **`RELATION` without `SHAPE`** is now legal — an untyped relation
  (members may be instances of any shape). Needed because We declares
  relations with no target type.
- **The instance root `value` is now set** (spec 5.1 already said it):
  memory-scope stores the address as the instance tree's root value on
  CREATE (and preserves it on UPDATE), including `/ME` and `/SCOPE`
  instances on the home scope. This is what makes `/SHAPE="addr"` an
  id lookup, and it is the precondition open point 9 names for safe
  edge parent-binding. The adapter's `patternToModelQuery` accepts the
  same root value forms — `/S="a"`, `/S={"a","b"}`, a union of them —
  and maps them to `where.id` (addresses are unique across classes, so
  a union of value roots is one `in:` set); a mixed symbol/value union
  and a negated value root inside a union are refused `not-supported`.
- **A `MATCH`'s `INSTANCE` child now carries the root's provenance**
  (spec 8.10 rule 4): author + time of the create. The signals had no
  other way to read who made an instance or when — a `by:<a>` capture
  returns the author but never the time — and We's record contract
  requires both (`author`, `createdAt`). The adapter stamps it from the
  executor's instance metadata (earliest link's author/time; the
  `createdAt`/`updatedAt` order keys already read it that way).
  Vector `65-match-instance-provenance` covers both implementations.

### ceptr-js limits hit (branch `agent-centric`, not fixed — reported)

- **Bug: repetition inside a capture group drops the capture.**
  `<c:COMMENT+>` / `<c:.*>` silently return no `c` — backtracking
  resets the open-group stack. Workaround (used by `*<c:X>`):
  `(<c:X>|.)*` — capture alternated with `any`, repeated. Found while
  probing; worth a real fix upstream.
- **`X!="v"` does not mean "field X differs".** `!=` negates the whole
  (symbol,value) pair: `STATUS!="done"` matches *any* child that is
  not `STATUS="done"` — including `TITLE`. To say "no `STATUS="done"`
  statement exists", write `~(.*,STATUS="done")`. Vector
  `negation-field`/`negation-absent` use the `~` idiom. Same for
  `X!={a,b}`.
- **Sequences are prefix-anchored** and must match at the first child;
  skip gaps with `.*` (or the `(|.)*` idiom).
- `by:<name>` author captures surface on `MatchResult.author`, not in
  `getMatchedNodes`; the binding exposes them as captures with a
  `value` (the agent id) and no nodes.
- Unknown symbol in a pattern throws `SemtrexParseError` → mapped to
  `REFUSAL invalid / PATTERN`.

### Flows (memory-scope)

- **Install**: `EMIT CREATE(FLOW <def>)` — `NAME`, `INPUT_TYPES`,
  `STATE(NAME, VALUE, ?REQUIRES <pattern>, ?CONSENSUS_RULE(N, ?FROM_ROLE
  <pattern>))`, `TRANSITION(ACTION_NAME, FROM_STATE, TO_STATE)`. A flow
  with no states is refused `invalid / FLOW`; a re-install of the same
  name → `already-exists`. Definitions surface in `DESCRIBE` →
  `SOCIAL_DNA`.
- **Run**: `EMIT CREATE(RUN(FLOW "n", INSTANCE <addr>))` starts a run —
  `mem://run-N`. The instance must exist and its shape must be one of the
  flow's INPUT_TYPES. Re-creating the same `(flow, instance)` run returns
  the existing address (the AD4M "start an instance" habit).
- **Move**: `EMIT PROPOSE(RUN <addr>, TO_STATE "s", ?RATIONALE …)` mints
  a proposal id (`mem://p-N`); `ACCEPT(PROPOSAL <id>)` joins the
  voter set; `REJECT(PROPOSAL <id>)` lets the proposer withdraw the
  proposal or an accepter withdraw their own vote (everyone else →
  `not-allowed`). PROPOSE checks, at send time: the run exists
  (`not-found`), the state exists (`invalid`), a transition reaches it
  from the CURRENT derived state (`not-allowed`), and the target's
  REQUIRES still matches the instance (`not-allowed`).
- **State is derived, never stored**, by AD4M's order rule (see
  "The order rule of the fold" below): walk from the first state; out
  of each state take the declared edge whose CONSENSUS_RULE was met
  **earliest**, timed by the voters' own statement times. Quorum
  belongs to the edge, pooled over its proposals: **distinct authors**
  (proposer plus accepters, filtered through FROM_ROLE when the rule
  names one). No CONSENSUS_RULE → `N 1`. memory-scope also requires
  the target's REQUIRES to match the instance *right now*. FROM_ROLE
  members are the agents captured as `<did:`/`<agent:` by the role
  pattern over the scope's instances (plus `AGENT` children, plus the
  injectable `hasRole`). Because the walk is re-run on every read, a
  retracted vote or an instance edit can *un-fire* a transition — a
  run can move backwards. Chosen over event-sourcing state because the
  spec says "computed, not stored".
- **`ASK /RUN(…)`**: runs are virtual instances scanned alongside stored
  ones; the derived tree is
  `RUN(FLOW "n", STATE "s", INSTANCE <addr>, PROPOSAL(TO_STATE, PROPOSER,
  ACCEPTED_BY*, FROM_STATE, ID, ?RATIONALE, ?OUTPUTS)*)`. RUN/PROPOSAL/
  ACCEPTED_BY carry provenance of the statement that made them; the
  derived SHAPE name in a MATCH is `"RUN"`. Live asks re-answer on
  every accept/reject (vector `flow-live-ask`).
- **`scope.as(agentId)`** returns a view that emits and asks as another
  agent on the SAME store — handles and live asks are shared. The
  vector format gained a `by` field on send steps for this
  (`requires: ["MULTI_AGENT"]`, the capability `MULTI_AGENT` is
  advertised alongside `FLOW`).
- **Transition ACTIONS run on fire** (memory-scope): after each
  committed EMIT the fold is re-run; a transition that fired carries
  out its `ACTION( <op> )` writes as statements authored by **the
  proposer** of the firing proposal (the draft leaves the author open
  — Section 9; this is the chosen default). Once-per-proposal: the
  writes are keyed on the firing proposal's id, so a vote retracted
  and re-cast does not double them (`firedActions`). `INSTANCE "this"`
  in an UPDATE/DELETE action resolves to the run's instance; an
  installed action is `UPDATE`/`DELETE` on `"this"` or a `CREATE` —
  anything else refuses `invalid FLOW/TRANSITION/ACTION*` at install.
  A write that itself refuses does not land (the move already
  counted — state is derived, not the writes).
- **`OPEN_TRANSITION` on the derived RUN tree**: one child per
  transition whose FROM_STATE is the current state —
  `OPEN_TRANSITION( ACTION_NAME, TO_STATE, MAY_PROPOSE, ?MAY_ACCEPT )`.
  `MAY_PROPOSE` is unconditional (proposing is a statement; the fold
  decides). `MAY_ACCEPT` is per-asking-agent: present when the asker
  satisfies the target state's FROM_ROLE (no rule or no role → open
  to all). The draft marks the symbol and form open (Section 8,
  "`OPEN_TRANSITION` is invented to show the form") — this is the
  chosen spelling; the answer is viewer-dependent by design, which
  also makes an EXPECT hash on a `/RUN` answer viewer-dependent.
  Capability marker `OPEN_TRANSITIONS` (both scopes claim it);
  `EXECUTED_ACTIONS` marks a scope that actually runs ACTIONS —
  claimed by memory-scope only.

### The order rule of the fold, and actions under re-derivation

*Corrected 12 Dec; order rule built 13 Dec. An earlier version of this
note said AD4M records fired edges and does not re-derive. That was
wrong.*

AD4M **re-derives** run state. Read on `origin/dev`,
`rust-executor/src/perspectives/flow_instance/mod.rs` and `fold/mod.rs`:
the state "is computed, every time, from the signed links that exist on
the graph right now". The recorded state is a cache the fold never
reads. Fired marks (`flowFired`) are a per-replica index for UIs and are
never an input to the fold (`pass.rs`). Retracting a vote that settled
an edge moves the flow back; `accept.rs` states this as the semantics.

**The order rule (built in both scopes).** The pure walk lives in
`packages/core/src/flow-fold.ts` (`foldFlowRun`). memory-scope
(`flow.ts`) and the adapter's fake executor both call it. It mirrors
`fold/mod.rs` at `9088ada10` (line numbers are in the file header):

- Walk from the first state. Out of each state, take the declared edge
  that reached quorum *earliest*. That is the n-th distinct eligible
  voter's own timestamp, floored at the walk's arrival in the state
  (`max(nth, after)`; no floor at genesis).
- Votes pool per edge, over the not-yet-consumed proposals on it.
  They are sorted by (parsed instant, voter, proposal id, raw time).
  The proposals whose votes were counted are consumed.
- Candidates rank by (instant, raw time, target state, first proposal
  id). So at equal times, the target state name decides.
- Contention: if a losing target is not reachable from the winner's
  target, the walk stops and the state stays where it is. Reachable
  means through hops that carry a proposal with a counted vote.
- `N 0` is never met. An absent rule is `N 1`.

Before this change, memory-scope folded proposals in creation order. A
late accept on an older proposal could then move a run that had
already taken another edge. Vectors:

- `68-flow-order-earliest-settled`: the late accept does not move the
  run.
- `69-flow-order-retract-moves-back`: taking back the settling vote
  moves the run back past a later edge.
- `70-flow-order-tie`: two edges are met in one EMIT (one timestamp).
  The tie goes to target `b` before `z`, although the `z` proposal is
  older.

memory-scope's host clock is now strictly increasing (+1 ms on a
collision), so two statements share a time only when they are in one
EMIT. The fake executor ticks once per link, so in its run of vector 70
the two accepts do not tie; they are ordered by time.

**Where the scopes and the executor still differ:**

- **Terminal edges.** The executor pools a terminal edge per *outputs
  commitment* (`fold/mod.rs` L368-400). A proposal with no commitment
  counts for nothing there. Neither scope does this: memory-scope has
  no outputs hash, and its vectors propose into terminal states
  without OUTPUTS.
- **Role eligibility time.** The executor gates each vote against the
  role windows *as of the vote's own timestamp* (`roles::eligible_votes`).
  The scopes gate against role membership *now*.
- **Guards.** The scopes re-check the target's REQUIRES on every walk,
  so an edited instance can move a run back. The executor's fold has
  no guard step: `requires` is checked when the proposal is made.
- **Voter identity.** The executor counts a person (several devices)
  as one voter (`Vote::voter`). The scopes count DIDs.
- **Contention is not visible.** The executor reports `contested`. The
  scopes stop the walk but do not show contention in the RUN tree.

Still open:

1. **Actions under re-derivation.** memory-scope runs a transition's
   ACTIONS once per firing (`firedActions`). If a vote is retracted and
   the state moves back, what an action already wrote stays. AD4M does
   not run actions yet, so nothing answers this today.
2. **Guards.** Read now: AD4M's fold "re-runs no guards at all"
   (`accept.rs` L10). The guard is checked when the proposal is made
   (`propose.rs` L11-12), and its result is sealed into the proposal's
   evidence hash. memory-scope re-checks REQUIRES on every walk. Which
   rule the spec takes is open.

### SIGNAL + RESOLVE (memory-scope)

- **Subscribing to a tag is `on('signal:<tag>', listener)`** — the
  smallest fit to the `Scope` interface (a listener on a named
  channel). Live-ask handles and signal handles share `on()`; the
  `signal:` prefix keeps the two namespaces apart. Subscription is
  per-VIEW (keyed by the view's agent); a `SIGNAL` is pushed to every
  *other* agent's listeners on the tag — the sender is not echoed —
  and `TO <agent>` limits delivery to that agent's views.
- **Received form**: the PAYLOAD tree itself with provenance
  `{author: <sender>, via: <scope address>, time: <host clock>}` and
  no proof — level `hosted`. The `via` names the hosting scope.
  Synchronous answer to the sender is a bare `RECEIPT` — the spec's
  "nothing", materialised so `send` still returns a tree.
- **RESOLVE hosts one language, `mem`**, an in-memory
  content-addressed store: `PUT(KIND "mem", VALUE(…tree…))` →
  `RECEIPT(ID "mem:<fnv1a>")`; the same value always resolves to the
  same address (like AD4M's `literal:`). `GET <addr>` returns the
  tree with the storing PUT's `{author, time}`; unknown address →
  `not-found RESOLVE/GET`; other languages → `not-supported`. PUTs
  carry no scope check and no batching — RESOLVE is a lookup, not an
  EMIT.

### Home scope (memory-scope)

- **`createMemoryHome({agent, neighbourhoods?})`** returns
  `{scope, neighbourhood(address)}` — a `MemoryScope` subclass that
  seeds a `ME(AGENT <did>)` instance (`ASK /ME` answers it) and treats
  `SCOPE(ADDRESS …, ?NAME …)` instances as the joined-neighbourhood
  list (`ASK /SCOPE`, live — join/leave re-answers).
- **`EMIT CREATE(SCOPE …)`** mints a neighbourhood on the registry
  (`nh://N`) and joins it; **`EMIT JOIN(ADDRESS …)`** joins one that
  exists on the shared registry (`not-found` otherwise,
  `already-exists` when re-joining); **`EMIT LEAVE(ADDRESS …)`**
  drops it (`not-found` when not a member). `PUBLISH` stays
  `not-supported` — creating *is* publishing on an in-memory node.
- **Sharing is by registry**: `createNeighbourhoodRegistry()` passed
  to several homes lets them join each other's neighbourhoods;
  `home.neighbourhood(addr)` hands out an ordinary `MemoryScope`
  view (agent = the home's agent) on that store — signals, flows and
  instances work exactly as on any scope. Not joined → `undefined`.
- The word is **neighbourhood** (a shared perspective); the `/SCOPE`
  symbol is the neutral name the draft keeps for the join list.
- A home is **single-agent**: multi-view (`as`) is meaningful for
  neighbourhood views, not the home itself. Capabilities add `HOME`.

## Deferred to later steps

- Pattern `#` count captures; value tests inside nested groups.
- VIEW / INTERPRETATION_HINT semantics (types exist in core).
- Provenance `level>=`, `@ROLE`, `at<T>` enforcement (parser accepts
  them; the scope always reports level UNSIGNED and has no roles —
  `hasRole` is injectable).
