# NOTES — decisions taken while implementing draft 0.1

`holon-access.md` is a design draft ("the tree and pattern notation is
mine and no parser has read it yet"). This file lists every place the
reference implementation (`packages/*`) had to choose a reading, plus
limits found in `ceptr-js` (branch `agent-centric`). Nothing in
`holon-access.md` was edited.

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

3. **Record model & field statements.** `EMIT CREATE(MODEL "Task",
   TITLE "x", …)` produces a stored tree whose *root* symbol is the
   upper-cased model name (`TASK`) and whose children are the field
   statements, each with provenance `{author, time}`. The `MODEL`
   statement itself is not stored as a child — the model is the root
   symbol. `MODEL` inside a `MATCH` carries the human model name
   (`"Task"`).

4. **`created`/`updated` order keys.** From the record rule (section
   4): `created` = time of the create statement, `updated` = latest
   statement time in the tree (updates bump it). ORDER KEY may also be
   any capture name; it sorts on the capture's first node value.
   Records missing the key sort last either direction; ties keep
   insertion order.

5. **Default order is insertion order.** With no ORDER, matches come
   back in record insertion order (needed for deterministic vectors).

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

12. **Validation.** Unknown model → `invalid CREATE/MODEL`; unknown
    field symbol → `invalid CREATE/<SYMBOL>` (resp. `UPDATE/…`);
    missing required field on create or removing a required field on
    update → `invalid CREATE/<FIELD>` / `UPDATE/<FIELD>`. Relation
    fields accept any string value (addresses are opaque to the
    scope).

13. **Model install = `EMIT CREATE(MODEL …)`.** `CREATE` with a
    `MODEL` child whose `children` (not `value`) hold NAME/PROPERTY/
    RELATION installs a model; `CREATE` with `MODEL "Name"` in `value`
    position creates a record. MODEL definitions are also validated
    (need a NAME; PROPERTY needs NAME+TYPE, RELATION needs NAME+MODEL).
    Re-installing an already-installed model name → `invalid
    CREATE/MODEL` rather than silently replacing a schema under live
    records.

14. **REFUSAL shape.** `REFUSAL(KIND k, WHAT "path", MESSAGE "…")`.
    `WHAT` uses `/`-joined symbol paths (`EMIT/PROPOSE`,
    `ENVELOPE/FOR`, `PATTERN/~`, `CREATE/BADFIELD`). MESSAGE is free
    text for humans; vectors match on KIND/WHAT only.

15. **`not-supported` set** for this scope: whole signals `SIGNAL`,
    `RESOLVE`; `EMIT` ops `PROPOSE`, `FLOW`, `GRANT`, `REVOKE`,
    `RETRACT`; `ENVELOPE/FOR` and a second `ORDER` key; pattern
    features `~` (contains), `<`, `>`, `#` (count captures). Anything
    else unknown under a known signal → `invalid` (it is malformed,
    not unimplemented).

16. **Addresses.** `mem://<n>` sequential. `CREATE` may carry
    `ID <addr>` to pin the address.

17. **Provenance levels.** The scope stamps `{author, time}` on field
    statements (level `UNSIGNED`, advertised in CAPABILITIES).
    `provenance.proof` is preserved if a statement arrives with it,
    never created.

## Pattern language surface

The spec's notation is loose (`/TASK(...)`, `*<c:COMMENT>`,
`STATUS={a,b}`). The binding normalises:

- `LABEL(` after a label → `LABEL/(` (descend)
- `*<name:X>` → `(<name:X>|.)*` — "capture every X child into `name`"
- `{…}` after a node is a provenance clause — passed through; a bare
  `={a,b}` / `!{a,b}` is a semtrex value/symbol set — passed through.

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

## Deferred to later steps

- `SIGNAL`, `RESOLVE` entirely (pub/sub bus + CAS resolve).
- `ENVELOPE/FOR` per-capture envelopes; pattern value tests `~`, `<`,
  `>`, `#`.
- FLOW / VIEW / INTERPRETATION_HINT semantics (types exist in core).
- Provenance `level>=`, `@ROLE`, `at<T>` enforcement (parser accepts
  them; the scope always reports level UNSIGNED and has no roles —
  `hasRole` is injectable).
