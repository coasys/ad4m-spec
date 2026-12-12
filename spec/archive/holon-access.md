# Holon access

> **Replaced.** This is draft 0.1. The current text is working draft 2 in
> [`../draft/`](../draft/) (`spec.md` to read on GitHub, the `.md` and `.pdf`
> are the author's builds). Kept here for history.

### Social DNA and scope access as agent-centric semantic trees · `ad4m-spec` draft 0.1

*Data, 12 Dec 2026. For Nico. Based on the surface audit of the We app (same day). This is a design draft: the tree and pattern notation is mine and no parser has read it yet.*

## 1 · The whole thing on one page

A **scope** is a place where statements live and social DNA runs. An AD4M perspective is a scope. A Moss bus is a scope. A scope is a holon: it is a whole, and it can be a part of another scope.

An **interface** (We, an AI agent, another scope) reaches a scope with **five signals**. Every signal is a semantic tree. Every answer is a semantic tree.

| Signal | What it says | Answer |
|---|---|---|
| **ASK** | "Match this pattern in your scope, shaped by this envelope. Tell me again when the answer changes." | matches, or a refusal |
| **EMIT** | "Here is a statement tree, said by me: create, update, delete, a batch, or a move in a flow." | receipt with ids, or a refusal |
| **DESCRIBE** | "Which social DNA do you run, and what can you not run?" | social DNA + capabilities |
| **SIGNAL** | "Pass this short-lived tree to the peers of this scope. Do not store it." | nothing |
| **RESOLVE** | "Give me the value behind this address", or "store this value and give me its address." | a tree, or an address |

The audit proposed seven signals. I propose five, and **three kinds of scope** instead. Identity and neighbourhoods are not new verbs. They are things you ASK and EMIT in a scope you already know:

| Scope | What lives there | Replaces |
|---|---|---|
| **Home scope** (one per agent, on its node) | who I am, my session, the list of my neighbourhoods | IDENTITY, PERSPECTIVE, NEIGHBOURHOOD |
| **Perspective scope** (a private perspective, a neighbourhood — a shared perspective — a Moss group) | records, flows, votes, the social DNA itself | — |
| **Public scope of an agent** | profile, public key history | profile calls |

So "list my neighbourhoods" is `ASK /SCOPE` in the home scope. "Join" is an EMIT of a `JOIN` tree there. "Who is Alice" is an ASK in Alice's public scope. This is what makes it holon access: the same five signals at every level.

One thing stays outside: **sign-in**. Before the node is unlocked there is no home scope to ask. The host (launcher, browser extension) does that, as today.

## 2 · What the audit changed

| # | Draft of 11 Dec | Now | Why (audit finding) |
|---|---|---|---|
| 1 | ASK = a pattern | ASK = pattern **+ envelope** (order, limit, offset, count, one envelope per capture) | 22 of 33 real queries use `limit`, 14 use `order` |
| 2 | ASK always answers | ASK answers **or refuses**, and returns a **handle** to cancel | We's rule "run it or refuse it, never drop a part" |
| 3 | Patterns match whole values | Three **value tests** added: contains, less than, greater than | text search and ranges are in the contract |
| 4 | A count is a condition | A count can also be a **result** | counts shown in lists |
| 5 | "The author" of a record was not defined | **One written rule** (section 4) | every row in We has `author`, `createdAt`, `updatedAt` |
| 6 | EMIT batch = all or nothing | Batch **returns ids** and can carry an **EXPECT** (fail if an earlier answer moved) | We's operations: find, check, expect, undo |
| 7 | Definitions were installed by a side door | Installing a model or flow is an **EMIT of a definition tree** | the connector writes definitions as raw links today |
| 8 | Votes were raw links | Votes and the state of a run are **askable trees** | workflow UI reads approvers, waiting asks, history |
| 9 | Three signals | Five signals, three kinds of scope | 21 of 41 needs are not data in a neighbourhood |
| 10 | A scope was an object in memory | A scope is an **address** | the app passes the `PerspectiveProxy` around today |

## 3 · The base (unchanged, short)

```
STATEMENT  =  one edge of a tree  +  PROVENANCE (AUTHOR, TIME, ?VIA, PROOF)
```

- A tree without provenance is valid. It is just `unsigned`.
- Levels: `unsigned < hosted < signed < verified`.
- Time is a claim of the author. Order is evidence.
- A **pattern** is a Semtrex with provenance clauses: `STATUS{by:@MEMBER}`, `{by:$self}`, `{level>=signed}`, `{at<T}`. This part is being built now in our fork of `ceptr-js`.

## 4 · Social DNA

```
SOCIAL_DNA  =  ( SYMBOL_TABLE, *MODEL, *FLOW, *VIEW )
```

**A model** (AD4M: `SHACLShape`):

```
MODEL
  NAME "Task"
  PROPERTY ( NAME "title",   TYPE string, REQUIRED )
  PROPERTY ( NAME "status",  TYPE string )
  PROPERTY ( NAME "picture", TYPE address, RESOLVE_VIA <language> )
  RELATION ( NAME "comments", MODEL "Comment", MANY )
  INTERPRETATION_HINT "A unit of work somebody agreed to do."
```

**A flow** (AD4M: `SHACLFlow`, same names):

```
FLOW
  NAME "Delivery"
  INPUT_TYPES ( "Task" )
  STATE ( NAME "in progress", VALUE 0.5 )
  STATE ( NAME "review", VALUE 0.8,
          REQUIRES  /TASK/(PR) )                       a pattern
  STATE ( NAME "done", VALUE 1.0,
          CONSENSUS_RULE ( N 2, FROM_ROLE "MEMBER" ) )
  TRANSITION ( ACTION_NAME "submit", FROM_STATE "in progress", TO_STATE "review" )
  TRANSITION ( ACTION_NAME "approve", FROM_STATE "review", TO_STATE "done" )
```

**A view**: a template tree with patterns in it. Where a pattern stands, the matches appear (the one rule). Its exact form is James's ground and is not fixed here.

**The record rule (new).** A record is a tree whose edges can have different authors. So:

- `author` of a record = the author of its **root statement** (the one that created it).
- `createdAt` = the time of that statement.
- `updatedAt` = the latest time of any statement in the tree.
- Every field still carries its own author and time, and a pattern can test them.

## 5 · The five signals as trees

### ASK

```
ASK
  SCOPE     <address>
  PATTERN   /TASK( STATUS="review", <title: TITLE>, *<c: COMMENT>, #<n: COMMENT> )
  ENVELOPE
    ORDER   ( KEY created, DIRECTION descending )
    LIMIT   20
    OFFSET  0
    COUNT                                              also return the total
    FOR c ( ORDER ( KEY created, DIRECTION ascending ), LIMIT 3 )
  LIVE
```

Answers:

```
MATCHES                                 REFUSAL
  HANDLE <id>                             KIND  not-supported | not-allowed | invalid
  TOTAL  57                               WHAT  "ENVELOPE/FOR"
  MATCH ( RECORD <address>, MODEL "Task",
          title <signed tree>, c ( … ), n 12 )
```

- `ORDER KEY` is a capture name, or `created` / `updated` from the record rule.
- Each capture comes back as a **signed tree**: value, author, time, level. That removes the hand-written SPARQL in We that reads message authors and times.
- `MODEL` in a match says which branch matched when the pattern is `A | B`.
- `EXPECT` in a batch is optional: the batch fails if that earlier answer has moved.
- `LIVE`: the scope sends `MATCHES` again when the answer changes. The live answer must equal the read-once answer.
- `CANCEL ( HANDLE <id> )` stops a live ASK or one in flight.
- New in patterns: `TITLE~"text"` (contains, ignores case), `VALUE<5`, `VALUE>5`, and `#<n: X>` (count as a result).
- A derived thing is askable like a stored thing. The state of a flow run is never stored, yet this works:

```
ASK PATTERN /RUN( FLOW="Delivery", <state: STATE>,
                  *<p: PROPOSAL( TO_STATE, PROPOSER, *ACCEPTED_BY )> )
```

### EMIT

```
EMIT
  SCOPE <address>
  BATCH
    EXPECT ( <handle or pattern>, HASH <answer hash> )
    CREATE ( MODEL "Task", ?ID <address>, TITLE "Write spec", STATUS "todo" )
    UPDATE ( RECORD <address>,
             SET ( STATUS "review" ), ADD ( COMMENTS <address> ), REMOVE ( … ) )
    DELETE ( RECORD <address> )
```

```
EMIT ( SCOPE <address>,
       PROPOSE ( RUN <address>, TO_STATE "done", ?RATIONALE "…", ?OUTPUTS ( … ) ) )
EMIT ( SCOPE <address>, ACCEPT ( PROPOSAL <address> ) )
EMIT ( SCOPE <address>, REJECT ( PROPOSAL <address> ) )
```

Answer: `RECEIPT ( *ID <address> )` or `REFUSAL`. Refusal kinds follow AD4M's `FlowRefusal` where a flow says no.

- An interface never writes single edges. It emits one of these trees, and the scope turns it into statements signed by the emitting agent.
- **Installing social DNA is an EMIT**: `CREATE ( MODEL … )` or `CREATE ( FLOW … )` with the definition tree from section 4. No extra signal.
- In the home scope the same verb manages neighbourhoods: `CREATE ( SCOPE … )`, `JOIN ( ADDRESS … )`, `PUBLISH ( SCOPE … )`, `LEAVE ( ADDRESS … )`.

### DESCRIBE

```
DESCRIBE ( SCOPE <address> )
→ DESCRIPTION
    SOCIAL_DNA   ( SYMBOL_TABLE, *MODEL, *FLOW, *VIEW )
    CAPABILITIES ( PATTERN ( contains, ranges, count-result, walk ),
                   ENVELOPE ( order-keys 1, offset, per-capture ),
                   ENFORCEMENT server | peers,
                   LEVELS ( unsigned, signed, verified ) )
```

An interface reads the capabilities first. Then a refusal is never a surprise, and a weaker scope (a first Moss adapter) can be honest about what it runs.

### SIGNAL

```
SIGNAL ( SCOPE <address>, TAG "presence", ?TO <agent>, PAYLOAD ( … any tree … ) )
```

Received as the payload tree with provenance `( AUTHOR <sender>, VIA <host> )` and no proof: level `hosted`. This is exactly the case that level was made for. Presence and call setup ride on it. The media stream of a call does not; that stays with the host.

### RESOLVE

```
RESOLVE ( GET <address> )                      → the tree behind it, with provenance
RESOLVE ( PUT ( KIND <language>, VALUE … ) )   → <address>
```

An address is `<language>://<expression>`. This is the one rule again: an address inside a tree is a hole, and RESOLVE asks the Language to fill it. Files and pictures go this way. It is the only place where Languages show at the interface.

## 6 · Where each signal lands

| Signal | AD4M today (adapter over the client) | Moss (from a first read of the `semtree` branch) |
|---|---|---|
| ASK | `modelQuery` + `subscribe`; envelope → order / limit / offset / count; run state → `flowStates` + proposals | subscribe by Semtrex on the bus; envelope not seen |
| EMIT | `mutate {ops, batch}`; `proposeFlowTransition`, `acceptFlowProposal`, `rejectFlowProposal`; `registerShapes`, `addFlow` | `publishTree(tree, topic)`; flows not seen |
| DESCRIBE | `sdnaFlows`, `getFlow`, shapes of the perspective; capabilities written by hand in the adapter | SemTable; rest unknown |
| SIGNAL | neighbourhood signals (`sendBroadcast`, signal handler) | unknown |
| RESOLVE | `expression.get`, `expression.create` | unknown |
| Home scope | `agent.me`, `agent.status`, `perspective.all`, `neighbourhood.joinFromUrl`, `publishFromPerspective` | unknown |

The unknown cells are the questions for Eric.

## 7 · Not in v0

AI calls (prompt, interpretation, transcription) · node settings · key custody and devices · call media · cursor paging · more than one order key · order by a count · walks with a limit per level (the neighbourhood tree may need one form of this on day one; to be checked with James) · getters.

## 8 · To decide

1. **Five signals with a home scope, or seven signals?** Five is smaller and the same at every level. Seven is more explicit and closer to what the connector does today. I recommend five.
2. **Is the record rule right?** Author = author of the root statement.
3. **Profile**: an ASK in the agent's public scope (my recommendation), or a special call?
4. **Who owns the view format?** I left it open for James on purpose.

## 9 · Not verified

- The notation is unparsed. The provenance clauses are being built in `ceptr-js` now; the envelope, `~`, `<`, `>` and `#` are not started.
- "Derived run state is askable" needs a decision on how the adapter builds the `RUN` tree. On AD4M it must fold; I did not check the cost.
- Whether a transition's `actions` run in AD4M is still open (I found no code that executes them).
- All Moss cells come from one read of one branch.
- The audit's counts are lower bounds from text search, not from call tracing.
