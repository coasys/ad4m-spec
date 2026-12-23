# LANGUAGE-LDK — a language written against the spec

**Status: DRAFT PROPOSAL.** Not built. This document says how a language
author could write a language directly against the spec instead of
against `ad4m-lang.wit`. Sentences marked *fact* describe existing code
or decided spec text. Everything else is a proposal.

## 1 · Facts today

- *Fact.* A language in AD4M is a component that fills a fixed list of
  WIT exports (`ad4m-lang.wit` v1.0.0): `lifecycle`, `expression`,
  `perspective-commit`, `perspective-query`, `perspective-sync`,
  `peers`, `telepresence`, `language-source`, `ui`, `interactions`,
  `mount`, `event-handlers`. The host reads the export table at load
  time: an export that is absent is a capability the language does not
  have ("presence = capability").
- *Fact.* In the spec a language is a **receptor**: an address that
  declares which trees it accepts (spec §6.1, §8.19.6; pull request 3
  changes this: a receptor receives any tree, and can learn). A language
  declares its protocol as `INTERACTION ( NAME, ACCEPTS, ANSWERS )`
  trees in DESCRIBE (§8.19.1). There is no CALL verb.
- *Fact.* A language that answers DESCRIBE, ASK and EMIT **is** a scope
  (§8.19.5). `packages/language-bridge` in this branch shows it: an
  unchanged link language is the store behind a spec scope. EMIT becomes
  a diff commit; ASK and LIVE answer from a local pool.
- *Fact.* DESCRIBE already carries the honest capability list
  (`CAPABILITIES ( PATTERN …, ENVELOPE …, LIVE, EXPECT, SIGNAL, …)`).
  The conformance runner reads it and skips what a scope does not
  declare. "What it can and cannot do" is already a tree, not a flag.

## 2 · Proposal: one handle, no fixed list

A spec-language is a component with **one required export**:

```
handle: func(signal: string) -> string        // a JSON tree in, a JSON tree out
```

plus the existing `lifecycle` exports (`name`, `version`, `init`,
`teardown`). Every call the host would make — sync, commit, query,
peers, telepresence — is a signal sent through `handle`:

```
handle( ASK    ( PATTERN /TASK ) )            → MATCHES | REFUSAL
handle( EMIT   ( CREATE … ) )                 → RECEIPT | REFUSAL
handle( DESCRIBE )                            → DESCRIPTION
handle( SYNC   ( … ) )                        → the sync capability
handle( PEERS  ( … ) )                        → the peers capability
```

The author writes the language the way a spec author writes a scope:
which signals it accepts, which trees inside them, which answers it
gives. What it cannot do, it refuses with a REFUSAL tree —
`not-supported` is an answer, not a missing export. Signals it does not
declare are refused by rule, and a test harness can read the refusal
kind.

A language declares what it can do in the tree it already returns:

- **CAPABILITIES** — the same child list a scope answers today.
- **PROTOCOL / INTERACTIONS** — the `ACCEPTS`/`ANSWERS` patterns of
  §8.19.1 for trees beyond the five signals.

## 3 · Example: a link language against the spec

A link sync language needs: a place to put diffs, a way to pull them
out, a revision, a diff callback. Written against the spec:

```
DESCRIBE → DESCRIPTION
  CAPABILITIES ( CARRIER, REVISION )
  PROTOCOL
    INTERACTION ( NAME "commit", ACCEPTS /COMMIT/(DIFF), ANSWERS /RECEIPT|/REFUSAL )
    INTERACTION ( NAME "render", ACCEPTS /RENDER,        ANSWERS /PERSPECTIVE )
    INTERACTION ( NAME "sync",   ACCEPTS /SYNC,          ANSWERS /RECEIPT )
```

The same module, mounted, is the store of a scope: `EMIT` maps to its
`COMMIT`, `render` pulls the initial state, the diff callback feeds
LIVE. `packages/language-bridge` is exactly that mapping over the
*existing* function names — this proposal changes nothing in what a
link language does, only in how it is asked.

## 4 · The smallest change AD4M would need

Keep `ad4m-lang.wit` as it is. Add **one optional export** to the
canonical world — `spec: func(signal: string) -> string` — and keep the
presence rule the executor already implements: at load time, if the
component exports `spec`, the language proxy routes its calls as trees
through `spec`; if not, it fills the flat exports as today. One
function, one `if`, no new world, no change to existing languages.
Signing, storage and clock stay host imports (`agent`, `storage`,
`runtime-utils`) — a language must not sign its own links.

## 5 · Open decisions (for a human)

1. **Wire form.** One `handle` per signal kind, or one total? This
   document picks one total; a per-kind set (`handle-ask`,
   `handle-emit`, `handle-sync`) reads closer to today's capability
   exports.
2. **Diff callback direction.** Today the language calls the host
   (`emit-perspective-diff`). A pure tree model would rather the host
   ask the language for diffs — but a callback is simpler and matches
   what every bootstrap language already does. Keep the host import?
3. **Identity inside signals.** A link's author is set by the host that
   signs it, not by the language. Should `handle` get the author as an
   argument, or must the language read `agent.did` itself?
4. **SYNC_STATE, REVISION, PEER as trees.** §6.3 makes the sync state
   askable; the bridge already synthesises `REVISION` and `PEER`
   records. Is a `/COMMIT`-style signal family the right spelling, or
   should sync stay an exported function set?
5. **Where a spec-language sits in an address.** §8.20 makes the
   scheme the language's content id — fine. But does a mounted
   spec-language need its own address form at all, or is it always a
   scope-internal component?
