# @ad4m-spec/adapter-ad4m

A spec `Scope` (from `@ad4m-spec/core`) whose `send(signal)` is carried
out by an AD4M perspective through today's JS client surface — `modelQuery`,
`client.subscribe`, `mutate`, `registerShapes`, `subjectClassesOf`. The
executor is not changed; this package exists to find what does not fit.

**Status: experiment.** Passing tests prove the translation layer, not a
real executor — the suite runs against `test/fake-perspective.ts`, an
in-memory port that mimics the client's surface. See GAPS.md for the
feature-by-feature fit table (the point of this package).

## Shape

```
signal ──▶ src/scope.ts ──▶ pure translators ──▶ Ad4mPerspectivePort (src/port.ts)
           ASK/LIVE/CANCEL    query.ts  pattern+envelope -> {className(s), ModelQueryJson}
           EMIT               emit.ts   op trees -> MutateOp[] + shape installs
           DESCRIBE           shapes.ts MODEL <-> ShapeJson, model catalog
           (rows)             rows.ts   hydrated instances + __links -> MATCH trees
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

Runs (all exercised by the shared vectors): `ASK` over record fields —
value/set/negated tests, `some`/`none`, `OR`/`NOT`, nested relation
patterns, `by:` author tests, `at` record-time tests, captures
(`<c:F>`, `*<c:X>`), `ENVELOPE` ORDER/LIMIT/OFFSET/COUNT, `LIVE` +
`CANCEL`, `EMIT` CREATE/UPDATE/DELETE/BATCH + model installs,
`EXPECT(PATTERN|HANDLE, HASH)` (as a *pre-check* — GAPS.md), `DESCRIBE`.

Refuses honestly (`not-supported` WHAT): `#` counts, `~"glob"`, `<`/`>`
value tests (the vectors pin the refusal; the executor could run them),
general `*`/`+`/`?`/`%`/`//`, provenance `level`/per-statement `at`/roles,
captures under `|`/`~`, `ENVELOPE/FOR`, SIGNAL, RESOLVE, all flow ops,
`AUTHOR` ≠ scope agent (`not-allowed`).

## Conformance

`test/conformance.test.ts` runs the shared vectors through
`createAd4mScope(fake)`: **31 pass, 1 skipped** — `30-describe`
requires `REPETITION`/`WALK`, which this adapter truthfully does not
claim (the vector gained the `requires` marker rather than a weaker
assertion; memory-scope still runs it).

`test/translators.test.ts` covers the pure layers (MODEL↔shape,
pattern→ModelQuery, EMIT→ops, rows→MATCHES) without a scope.

## Wiring a real executor (untested here)

`perspective` needs: `uuid`, `client` (`PerspectiveClient`), `modelQuery`,
`mutate`, `registerShapes`, `shapes`, `subjectClassesOf`, `sdnaFlows`,
`getFlow`/`addFlow` + the flow proposal calls — the port is exactly that
list, copied with file:line references in `src/port.ts`. `npm test` will
never touch a real executor; a live run needs an AD4M executor with a
perspective and a DID for `agent`.
