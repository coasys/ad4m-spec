# @ad4m-spec/adapter-ad4m

A spec `Scope` (from `@ad4m-spec/core`) whose `send(signal)` is carried
out by an AD4M perspective through today's JS client surface — `modelQuery`,
`client.subscribe`, `mutate`, `registerShapes`, `subjectClassesOf`. The
executor is not changed; this package exists to find what does not fit.

**Status: experiment.** Passing tests prove the translation layer, not a
real executor — the suite runs against `test/fake-perspective.ts`, an
in-memory port that mimics the client's surface. See GAPS.md for the
feature-by-feature fit table (the point of this package), and MAP.md
for the spec-operation → function → AD4M-call map.

## Shape

```
signal ──▶ src/scope.ts ──▶ pure translators ──▶ Ad4mPerspectivePort (src/port.ts)
           ASK/LIVE/CANCEL    query.ts  pattern+envelope -> {className(s), ModelQueryJson}
           EMIT               emit.ts   op trees -> MutateOp[] + shape installs
           DESCRIBE           shapes.ts SHAPE <-> ShapeJson, shape catalog
           (rows)             rows.ts   hydrated instances + __links -> MATCH trees
           (flows)            flowmap.ts, flowguards.ts  FLOW <-> SHACLFlow, guards
           (errors)           errors.ts, expressions.ts
```

`port.ts` re-declares the wire types and the method signatures read from
the ad4m repo (`origin/dev` @ `942b05b88c02dd48354da4369a1607c9ef3155b4`).
A real `PerspectiveProxy` satisfies `Ad4mPerspectivePort` structurally;
live queries go through `perspective.client` (`PerspectiveClient`), which
the port requires as `port.client`.

## Usage

```ts
import { createAd4mScope } from '@ad4m-spec/adapter-ad4m';

const scope = createAd4mScope({
  perspective,                  // a PerspectiveProxy-shaped object
  agent: 'did:key:z…',          // the DID this scope signs for
  namespace: 'spec://',         // URIs minted for class/property paths
});
```

## What runs, what refuses

Runs (all exercised by the shared vectors): `ASK` over instance fields —
value/set/negated tests, `some`/`none`, `OR`/`NOT`, nested relation
patterns, `by:` author tests, `at` instance-time tests, captures
(`<c:F>`, `*<c:X>`), `ENVELOPE` ORDER/LIMIT/OFFSET/COUNT, `LIVE` +
`CANCEL`, `EMIT` CREATE/UPDATE/DELETE/BATCH + shape installs,
`EXPECT(PATTERN|HANDLE, HASH)` (as a *pre-check* — GAPS.md), `DESCRIBE`,
flows (`CREATE FLOW`→`addFlow`, `CREATE RUN`→a `FlowInstance`,
PROPOSE/ACCEPT/REJECT→the flow calls, `ASK /RUN` folded client-side),
`ASK` for open transitions (`OPEN_TRANSITION` children on the derived
RUN tree, role-gated `MAY_ACCEPT` re-checked through `modelQuery`),
`SIGNAL` when a neighbourhood port is wired, `RESOLVE` when an
expression port is.

Refuses honestly (`not-supported` WHAT): `#` counts, `!F` symbol
negation, general `*`/`+`/`?`/`%`/`//`, value tests inside nested
groups, provenance `level`/per-statement `at`/`by:role`/`by:<cap>`,
captures under `|`/`~`/nesting, RESOLVE languages other than `mem`,
`AUTHOR` ≠ scope agent (`not-allowed`), and anything needing
per-author statements on one field (`COEXISTING_VALUES`).

TRANSITION `ACTIONS` install as `AD4MAction[]` (`UPDATE`/`this` ops
map to `setSingleTarget`/`addLink`/`removeLink`; other op forms
refuse `invalid FLOW/TRANSITION/ACTION*` at install) — but nothing
executes them: the executor stores `FlowTransition.actions` and no
code found runs it. The adapter therefore does not claim
`EXECUTED_ACTIONS`, and vectors that need executed actions skip it.

## Conformance

`test/conformance.test.ts` runs the shared vectors through
`createAd4mScope(fake)`: **55 pass, 8 skipped** — `30-describe`
requires `REPETITION`/`WALK`, `53`/`54` require `HOME`,
`56`/`57` (the café vectors) require `COEXISTING_VALUES` (a scalar
write clobbers every author's link on the predicate — GAPS.md),
and `58`/`59`/`62` require `EXECUTED_ACTIONS`.
The adapter truthfully claims none of them.

`test/translators.test.ts` covers the pure layers (SHAPE↔ShapeJson,
pattern→ModelQuery, EMIT→ops, rows→MATCHES) without a scope.

## Wiring a real executor (untested here)

`perspective` needs: `uuid`, `client` (`PerspectiveClient`), `modelQuery`,
`mutate`, `registerShapes`, `shapes`, `subjectClassesOf`, `sdnaFlows`,
`getFlow`/`addFlow` + the flow proposal calls — the port is exactly that
list, copied with file:line references in `src/port.ts`. `npm test` will
never touch a real executor; a live run needs an AD4M executor with a
perspective and a DID for `agent`.
