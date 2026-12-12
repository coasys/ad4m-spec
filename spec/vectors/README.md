# Test vectors

Language-neutral conformance vectors for the holon-access signals
(`spec/holon-access.md`, draft 0.1). A `Scope` implementation in any
language should pass all of them by implementing only the two
operations:

- `send(signal: Tree) -> Tree` — synchronous answer
- `on(handle, listener)` — receive pushed live answers

Trees are plain JSON: `{ "symbol": NAME, "value"?: string|number|bool|null,
"children"?: [...], "provenance"?: {...} }`.

## File format

Each `*.json` file is one vector:

```json
{
  "name": "short-name",
  "agent": "did:test:alice",
  "requires": ["LIVE"],
  "steps": [ ... ]
}
```

| field | meaning |
|---|---|
| `name` | test name |
| `agent` | informational: the agent id the scope is assumed to belong to. Signals carry no provenance unless written explicitly — an implementation may treat missing provenance as "the scope's own agent". Steps that carry `provenance.author` test the not-allowed path. |
| `requires` | optional list of capability symbols (as reported by `DESCRIBE` → `CAPABILITIES`, upper-cased, searched through the whole subtree). A runner may skip the vector when the scope does not report them. |
| `steps` | ordered list, see below |

## Steps

```json
{ "send": <signal tree>, "expect": <tree pattern>, "by"?: "did:test:bob" }
```

Send the signal, match the synchronous answer against the pattern.
`by` is optional: when present the signal goes through the scope's
view for that agent (`scope.as(agentId)` — one store, another author)
instead of the scope itself. Vectors using it should require
`MULTI_AGENT`; scopes without multi-agent views skip them.

```json
{ "expectLive": { "handle": "$h", "expect": <tree pattern> } }
```

Wait for the next answer pushed on `handle` and match it.

```json
{ "expectLive": { "handle": "$h", "none": true } }
```

Assert that *no* answer arrives on `handle` within a short settle
window (the TypeScript runner uses 30 ms; a live answer, when
expected, may wait up to 150 ms).

```json
{ "subscribe": { "key": "q-bob", "handle": "signal:presence", "by"?: "did:test:bob" } }
```

Subscribe through `on(handle, listener)` and collect pushed answers
under `key`, which later `expectLive` steps reference. `handle` is
whatever the scope's `on()` takes — a live-ask handle for ASK pushes,
or `signal:<tag>` for SIGNAL delivery (memory-scope convention).
`by` routes through `scope.as(agentId)` like on send steps.

## Tree patterns (in `expect`)

A pattern is a JSON object matching structurally:

- `{"symbol": "X"}` — symbol must equal `X`. `"*"` matches any symbol.
- `"value": v` — exact match. `"*"` requires *some* value.
  `"$name"` binds the actual value to `name` on first use, compares
  it afterwards (use for instance addresses and live handles).
- `"children": [...]` — same length, same order. A final element `"..."`
  allows unmatched trailing children. `"children": "*"` skips checking.
- `"provenance": "*"` — provenance must be present.
  `"provenance": {"author": "...", "time": "..."}` — per-field match;
  each field is a literal, `"*"`, or `"$name"`.
- The whole pattern may also be the string `"*"` — matches anything.

`$name` inside a `send` tree is substituted with the bound value and
**must** already be bound.

`$name` appearing as the value of a `HANDLE` node in `expect` is
special: the runner subscribes via `on()` to whatever it binds to, so
later `expectLive` steps can reference it.

## Deterministic values

Vectors only bind or wildcard things a scope may choose freely
(instance addresses, handles, timestamps). Everything asserted
literally is deterministic — including the `EXPECT`/`HASH` literals,
which are FNV-1a-32 hashes over the canonical answer encoding defined
in `packages/core/src/tree.ts` (`answerHash`). A non-TS implementation
needs the same canonicalisation to run the EXPECT vectors; the
encoding is documented there and in `spec/NOTES.md`.

## Running

The TypeScript runner is `runConformance(name, makeScope)` in
`packages/conformance`. `packages/memory-scope` runs the whole suite
(`npm test`).
