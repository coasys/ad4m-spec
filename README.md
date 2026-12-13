# ad4m-spec

**AD4M, said in agent-centric semantic trees — a working draft, plus
implementations that pin it down.** This is an experiment. The
notation is not final.

![Figure 1: the claim](spec/draft/figures/fig01.png)

## What this is

The draft claims one small addition to Ceptr's semantic trees is
enough to describe all of AD4M — perspectives, neighbourhoods, social
DNA and languages: **every part of a tree says who said it.**

An interface reaches a *scope* — a place where signed statements
live — through five signals: `ASK`, `EMIT`, `DESCRIBE`, `SIGNAL`,
`RESOLVE`. Every signal and every answer is a semantic tree. This
repo holds the draft, language-neutral test vectors that pin it down,
a reference scope that passes all of them in memory, and an adapter
that runs the same signals on an AD4M perspective.

## Start here

- [spec/draft/spec.md](spec/draft/spec.md) — the draft,
  GitHub-readable. Main sections:
  [why agent-centric trees](spec/draft/spec.md#3--why-agent-centric-trees),
  [the five signals](spec/draft/spec.md#4--the-one-rule-and-the-five-signals),
  [social DNA](spec/draft/spec.md#5--social-dna-as-trees),
  [languages as protocols](spec/draft/spec.md#6--languages-are-protocols),
  [open questions](spec/draft/spec.md#9--open-questions-and-what-we-would-like-from-you).
- [spec/draft/ad4m-in-agent-centric-trees-working-draft-2.pdf](spec/draft/ad4m-in-agent-centric-trees-working-draft-2.pdf)
  — the typeset version.
- [spec/API.md](spec/API.md) — the whole API surface as trees and
  Semtrex patterns, by receptor (agent, language, perspective).
- [spec/vectors/README.md](spec/vectors/README.md) — the vector
  format.
- [packages/adapter-ad4m/GAPS.md](packages/adapter-ad4m/GAPS.md) —
  where AD4M today fits the spec and where it does not.
- [spec/NOTES.md](spec/NOTES.md) — decisions taken and ambiguities
  found while implementing.

## Social DNA first

The current focus is social DNA: shapes, flows, and what several
agents saying different things looks like. A walk through the real
signals — each one is a step out of a conformance vector, linked.

**Define a shape** ([55-cafe-place.json](spec/vectors/55-cafe-place.json)):
a café's `Place` — `name` is required, readable by its creator;
`rating` is readable by all, writable by members. `READ`/`WRITABLE_BY`
are stored and described, not yet enforced (see the checklist).

```
EMIT ( CREATE ( SHAPE
    NAME "Place"
    PROPERTY ( NAME "name",   TYPE "string",  REQUIRED,
               READ "creator", WRITABLE_BY "{by:^}" )
    PROPERTY ( NAME "rating", TYPE "integer",
               READ "all",     WRITABLE_BY "{by:@MEMBER}" ) ) )
```

**Create an instance** ([56-cafe-two-voices.json](spec/vectors/56-cafe-two-voices.json)):
Alice lists the café — the answer is a `RECEIPT` carrying the new
address.

```
EMIT ( CREATE ( SHAPE "Place", NAME "Café Central", RATING 5 ) )
→ RECEIPT ( ID <place-1> )
```

**Ask with a pattern** ([56-cafe-two-voices.json](spec/vectors/56-cafe-two-voices.json)):
the `*<r:RATING>` star-capture returns every RATING statement, with
its author.

```
ASK ( PATTERN /PLACE(*<r:RATING>) )
```

**Two agents, different values** ([56-cafe-two-voices.json](spec/vectors/56-cafe-two-voices.json)):
Bob rates the same café 2. Both statements stay — the answer lists
`RATING 5 ✍ Alice` and `RATING 2 ✍ Bob`, and `{by:$self}` picks out
your own ([57-cafe-read-mine.json](spec/vectors/57-cafe-read-mine.json)).

```
EMIT ( UPDATE ( INSTANCE <place-1>, SET ( RATING 2 ) ) )    by Bob
```

**Define a flow** ([58-flow-actions.json](spec/vectors/58-flow-actions.json)):
approval needs two distinct authors; the transition's `ACTIONS` are
writes that run when the move happens — `this` is the run's instance.

```
EMIT ( CREATE ( FLOW
    NAME "Approve",  INPUT_TYPES "Task"
    STATE ( NAME "todo",     VALUE 0 )
    STATE ( NAME "approved", VALUE 1, CONSENSUS_RULE ( N 2 ) )
    TRANSITION ( ACTION_NAME "approve", FROM_STATE "todo",
                 TO_STATE "approved",
                 ACTIONS ( ACTION (
                     UPDATE ( INSTANCE "this",
                              SET ( STATUS "approved" ) ) ) ) ) ) )
```

**Propose and accept until consensus**
([58-flow-actions.json](spec/vectors/58-flow-actions.json)): the
proposal fires when Alice's plus Bob's statements count two distinct
authors — the state is derived, never stored, and the action writes
`STATUS "approved"` as the proposer.

```
EMIT ( PROPOSE ( RUN <run-1>, TO_STATE "approved" ) )   by Alice
EMIT ( ACCEPT ( PROPOSAL <p-1> ) )                    by Bob
```

**Ask what I can do** ([60-flow-open-transitions.json](spec/vectors/60-flow-open-transitions.json)):
open transitions from the current state, and whether the asking agent
may propose or accept ([61-flow-open-role.json](spec/vectors/61-flow-open-role.json)
shows `MAY_ACCEPT` gated by a role).

```
ASK ( PATTERN /RUN/(.*,<t:OPEN_TRANSITION>,.*) )
→ … OPEN_TRANSITION ( ACTION_NAME "finish", TO_STATE "done",
                      MAY_PROPOSE, MAY_ACCEPT )
```

## What works today

`npm test` runs 211 checks (198 pass, 13 skipped — the skips are
capability-gated: a scope that truthfully doesn't claim a capability
skips the vectors needing it). The
**real AD4M executor** column is "not run" everywhere: the adapter is
exercised against a fake client
(`packages/adapter-ad4m/test/fake-perspective.ts`), which proves the
translation layer and nothing more.

| feature | memory scope | AD4M adapter (fake) | real executor | vectors |
|---|---|---|---|---|
| shapes: install, properties, relations, `READ`/`WRITABLE_BY` stored | ✅ | ✅ | not run | 01, 30, 55 |
| instances: create, update SET/ADD/REMOVE, delete | ✅ | ⚠️ `REMOVE F="v"` on a scalar has no conditional form → refused `not-supported`; an instance matching two equally specific classes refuses `invalid` rather than guessing | not run | 02, 14–17, 65 |
| BATCH (atomic) + receipt ids | ✅ | ✅ | not run | 18, 19 |
| EXPECT (pattern/handle hash pre-condition) | ✅ | ⚠️ pre-check, not atomic (GAPS) | not run | 20, 21 |
| ASK: value/set/negated tests, `~(...)`, alternation (incl. OR-groups AND'd) | ✅ | ✅ | not run | 03–07, 64 |
| ASK: nested relation patterns | ✅ | ✅ | not run | 08 |
| ASK: repetition `*` | ✅ | ⚠️ star-capture idiom only | not run | 08, 56, 60 |
| ASK: repetition `+`/`?`, walks `%`, `//` descend | ⚠️ claimed as capability (30), parsed by ceptr-js, no vector exercises them | ❌ no ModelQuery form | not run | — |
| ASK: `!F`, `#` count tests | ⚠️ `!F` not pinned by a vector; ❌ `#` deferred | ❌ both | not run | — |
| ASK: captures `<c:F>`, `*<c:X>`, unions | ✅ | ⚠️ star-capture idiom only | not run | 08, 41, 60 |
| ASK: value tests `~` contains, numeric `<`/`>` ranges | ✅ | ✅ — the wire type is f64; string/time ranges refuse `not-supported` (no silent empty answer) | not run | 33, 34, 34b |
| ASK: provenance `by:$self`/`by:"did"` | ✅ | ✅ | not run | 25, 26, 48 |
| ASK: provenance `at`, `level`, `by:role`, `by:<cap>` | ❌ deferred (parser accepts) | ❌ | not run | — |
| ENVELOPE: ORDER/LIMIT/OFFSET/COUNT, FOR per capture | ✅ | ✅ | not run | 09–13 |
| LIVE ask + CANCEL | ✅ | ✅ | not run | 22–24, 47 |
| refusals: invalid / not-found / not-allowed / not-supported / unavailable | ✅ | ✅ | not run | 27–29, 43, 49, 65 |
| coexisting values (per-author SET on one field) | ✅ | ❌ executor `set` clobbers all authors | not run | 56, 57 |
| reading rules `READ`, `WRITABLE_BY` | ⚠️ stored + DESCRIBE'd, not applied | ⚠️ same | not run | 55 |
| flows: install, run, propose/accept/reject, consensus + REQUIRES + FROM_ROLE | ✅ | ✅ (guards → ModelQuery, one-way) | not run | 38–46, 48, 49 |
| transition ACTIONS execute on fire | ✅ | ❌ `EXECUTED_ACTIONS` unclaimed (executor stores them, runs none) | not run | 58, 59, 62 |
| open transitions (`OPEN_TRANSITION`, role-gated `MAY_ACCEPT`) | ✅ | ✅ derived client-side | not run | 60, 61 |
| malformed flow actions refused at install | ✅ | ✅ | not run | 63 |
| DESCRIBE: symbols, shapes, flows, capabilities | ✅ | ✅ — guards/actions surface as stored JSON (one-way) | not run | 30, 30b, 38, 55 |
| SIGNAL | ✅ | ✅ needs neighbourhood port | not run | 50, 51 |
| RESOLVE (`mem` language) | ✅ | ✅ needs expression port | not run | 52 |
| home scope (`/ME`, `/SCOPE`, JOIN/LEAVE) | ✅ | ✅ | not run | 53, 54 |
| provenance on statements | ✅ unsigned | ⚠️ signed, `level` semantics not applied | not run | (all) |
| coverage / seal (signed whole trees) | ❌ not used here. Built and tested in the ceptr-js fork only ([coasys/ceptr-js#2](https://github.com/coasys/ceptr-js/pull/2)); this repo depends on the branch without it | ❌ | not run | — |
| global anchors / IRIs on symbols | ❌ (local names + free strings today) | ❌ | not run | — |
| CID canonical encoding | ❌ | ❌ | not run | — |
| languages as protocols (`INTERACTION` trees on DESCRIBE) | ❌ | ❌ | not run | — |
| views | ❌ | ❌ | not run | — |
| grants | ❌ | ❌ | not run | — |

## What is coming

Ordered, top first:

- [ ] **We adapter** — views → We templates, behind `BackendPorts`.
- [ ] **Run against a real executor** — the adapter today proves the
      mapping against a fake; the same vectors against a live executor
      are next.
- [ ] **Agent-centric trees upstream to Ceptr** — provenance, coverage
      and the SemTable path in the ceptr-js fork:
      [coasys/ceptr-js#1](https://github.com/coasys/ceptr-js/pull/1),
      [coasys/ceptr-js#2](https://github.com/coasys/ceptr-js/pull/2).
- [ ] **IRIs / global anchors + CID encoding** in the tree library
      (symbols carry anchors; canonical encoding gives content ids).
- [ ] **Languages as protocols** — `INTERACTION ( NAME, ACCEPTS,
      ANSWERS )` trees on DESCRIBE; reading rules enforced through
      them.
- [ ] **Moss adapter** — the second implementation the draft's claim
      is about.
- [ ] **Rust vector runner** — the vectors are language-neutral JSON;
      a Rust runner drives a Rust scope the same way.

## Layout

- [`spec/draft/`](spec/draft) — working draft 2 (markdown + PDF +
  sources + rendered figures, rebuildable).
- [`spec/vectors/`](spec/vectors) — 68 conformance vectors, plain JSON,
  language-neutral.
- [`spec/NOTES.md`](spec/NOTES.md) — implementation decisions and
  ambiguities.
- [`spec/archive/`](spec/archive) — earlier drafts (superseded).
- [`packages/core`](packages/core) — `Tree` type, the five signals,
  social-DNA builders/readers. MIT, zero dependencies.
- [`packages/ceptr-binding`](packages/ceptr-binding) — the only
  package that imports ceptr-js: tree↔SemNode, SemTable, pattern
  parsing and matching.
- [`packages/memory-scope`](packages/memory-scope) — reference
  in-memory scope (one agent per view, shared store). Runs the whole
  vector suite.
- [`packages/adapter-ad4m`](packages/adapter-ad4m) — a `Scope` that
  runs the signals on an AD4M perspective through the client API;
  [GAPS.md](packages/adapter-ad4m/GAPS.md) is the honest fit table.
- [`packages/conformance`](packages/conformance) — the vector runner:
  `runConformance(name, makeScope)` drives any scope through
  `send`/`on` only.

## Run it

`ceptr-js` is a local `file:` dependency today — a fresh clone does
not install yet. You need a checkout of `ceptr-js` on branch
`agent-centric` as a **sibling directory** of this repo
(`packages/ceptr-binding/package.json` points to
`file:../../../ceptr-js`), then:

```
npm install
npm test     # vitest: unit tests + all spec vectors
npx tsc --noEmit -p tsconfig.json   # typecheck
```

To check another implementation against the vectors:

```ts
import { runConformance } from '@ad4m-spec/conformance';

runConformance('my-scope', async () => myScope);
```

## Licence

MIT for this repository — except `packages/ceptr-binding`, which
depends on ceptr-js (GPL-3.0): it is the only package that imports
ceptr-js, and that licence propagates to anything that links it.
