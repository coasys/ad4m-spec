# ad4m-spec

**A design draft and a first reference implementation. This is an
experiment — nothing here is stable.**

An interface (an app) reaches a *scope* — a place where signed
statements live — with five signals: `ASK`, `EMIT`, `DESCRIBE`,
`SIGNAL`, `RESOLVE`. Every signal and every answer is a semantic tree.
`spec/holon-access.md` is the draft; this repo pins it down with
language-neutral test vectors and a TypeScript implementation that
passes them.

## Layout

```
spec/holon-access.md    the design draft (draft 0.1)
spec/NOTES.md           decisions + ambiguities found while implementing
spec/vectors/*.json     conformance vectors (language-neutral)
spec/vectors/README.md  the vector format

packages/core           tree type, signal builders, Scope interface.
                        MIT, zero runtime dependencies.
packages/ceptr-binding  the ONLY package that may import ceptr-js:
                        Tree <-> SemNode, SemTable from MODEL trees,
                        pattern parsing + matching.
                        ceptr-js is GPL-3.0 — that licence propagates
                        to anything that links this package. It is a
                        file: dependency for now, to become a git
                        dependency on coasys/ceptr-js#agent-centric.
packages/memory-scope   a reference Scope kept in memory for one agent:
                        models, records, validation, envelopes, live
                        asks, EXPECT. Runs the whole vector suite.
packages/conformance    runConformance(name, makeScope) — drives any
                        Scope over spec/vectors via send/on only.
```

## Run it

```
npm install
npm test          # vitest: unit tests + all spec vectors
npx tsc -b        # typecheck
```

To check another implementation against the vectors:

```ts
import { runConformance } from '@ad4m-spec/conformance';

runConformance('my-scope', async () => myScope);
```

## Not here yet

The AD4M client adapter (`modelQuery`/`subscribe`/`mutate`) and the We
app plug-in are step 2+. `SIGNAL`, `RESOLVE`, flows, views, and the
`~` `<` `>` `#` pattern value tests are deliberately unimplemented —
the memory scope answers `REFUSAL not-supported` for them.
