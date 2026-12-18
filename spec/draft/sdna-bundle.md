# Social DNA and Social DNA bundles, in agent-centric semantic trees

<p class="sub"><b>Working draft 3.4.</b> Not final. The notation is not parsed by any tool yet. 14 Dec 2026.</p>

This document specifies **social DNA**: the definitions that make a shared space work. Its core is three kinds of definition, written with one set of tree conventions:

- a **shape** says what a thing is;
- a **flow** says how a thing moves from state to state, and who must agree;
- a **view** says how things are shown and used.

Part A specifies these three. Part B holds the rest of perspective DNA (roles, the space policy, `/CAN`, themes, the bundle and its install). Part B keeps the decisions made so far, and will be iterated later. A keyword table is at the end (§15).

Everything here is a semantic tree or a Semtrex pattern over semantic trees, as in [spec.md](https://github.com/coasys/ad4m-spec/blob/main/spec/draft/spec.md) and [../API.md](https://github.com/coasys/ad4m-spec/blob/main/spec/API.md). A bundle carries no code.

---

## 0 · The parts, and how they work together

![Overview: a perspective holds bundles (shapes, flows, views) and the space's own parts](figures/sdna-overview.svg)

<p class="cap">Figure 1 · A perspective. Bundles hold definitions. The space's own parts sit beside them. The scope runs both.</p>

A **perspective** is one agent's copy of a shared space. It holds two kinds of thing:

1. **Bundles.** A **bundle** is a signed package of definitions: shapes, flows, views, and the **role slots** its flows use. Every definition lives in a bundle. What a space makes by hand lives in its **local bundle**, which every space has.
2. **The space's own parts.** These are data, never definitions: roles and grants (who holds which position), the policy (who may write what), wirings (which role fills a bundle's slot), runs (flows in progress), themes and the instances themselves.

```
PERSPECTIVE (a space)
  BUNDLE *            installed social DNA: definitions only          §11
    SHAPE *             what things are, with anchors                 §3
    FLOW *              how things move; an OPERATION is one step     §4
    VIEW *, FRAGMENT *  how things are shown and used                 §5
    NEEDS_ROLE *        role slots its flows use                      §6.4
  ── the space's own parts, outside every bundle ──
  Role *, RoleGrant *   positions, and who holds them when            §6
  Policy *              who may write what, in versions               §7
  Wiring *              bundle slots → the space's roles              §11.9
  RUN *                 a flow on one instance: proposals, votes,     §4.5
                        flow receipts
  THEME *               how things look                               §10
  instances             the data itself
```

Each part has one job. They meet at the **scope**, the part of the agent's runtime that holds the perspective, answers reads and judges writes:

1. **Shapes** say what a thing is. A view reads things through shapes. A flow moves things of a shape.
2. **Flows** say how a thing moves, what must be true first, who must agree, and which writes happen at the end. Any agent may complete a flow once its rules hold.
3. **Views** show data and offer the actions the scope allows. A view holds no rule.
4. **Roles, grants, the policy and wirings** say who may do what. They are the space's, not a bundle's.
5. **`/CAN`** is the scope's answer to "what can I do here, now?" (§9). A view draws its buttons from it.

```
     VIEW ──ASK pattern, LIVE──────────────►  SCOPE  ◄── BUNDLE ( SHAPE, FLOW, VIEW, NEEDS_ROLE )
       │                                        │    ◄── Role, RoleGrant, Policy, Wiring, RUN, instances
       ├──ASK /CAN(AT=<node>) ─────────────────►│  computes from flows + policy + grants
       │◄── ACTION ( NAME, OP … ) ──────────────┤
       └──EMIT <OP with holes filled> ─────────►│  judges again, writes, signs
```

A **host** (We, the Coasys app, a Moss tool, an AI agent) is only the thing in between. It passes signals on and draws components. So a view works the same in every host that speaks the five signals (§1.3).

---

# Part A · Shapes, flows and views

Part A defines the three core kinds. §1 gives the notation. §2 shows all three side by side on one example. §3, §4 and §5 specify each. Inside a perspective, every definition sits in a `BUNDLE`, so its full path is `/BUNDLE/SHAPE`, `/BUNDLE/FLOW` and so on; this part writes them short.

## 1 · Base

### 1.1 Notation

As in API.md §0.1.

```
TREE  = ( SYMBOL, ?VALUE, *TREE, ?PROVENANCE )
/X(A, B)      a pattern: X with children A and B       ?X optional, *X repeats, +X one or more
<n: X>        capture X as n                          $self, $this, $scope   bound names
X{by:…}       a provenance clause                      →   the answer
%X            walk: X at any depth
```

A tree is written `X ( A, B )` on one line, or indented, one child per line. The two are the same tree.

### 1.2 Provenance clauses

Every node can carry provenance: author, time, optional host (`VIA`), optional proof. A pattern can test it (API.md §0.3):

```
X{by:"did:…"}   X{by:$self}   X{by:@ROLE}    who said it
X{level>=signed}                             how much stands behind it
X{at>="T"}  X{at<"T"}                        when
X{distinct:by}                               count authors, not statements
```

`LEVEL` is `unsigned < hosted < signed < verified`. A clause list joined by `,` must all hold.

`@ROLE` means: an author who **held** the role at the time of the statement tested (§6.3). Inside a bundle, `@X` names the role slot `x`, read through the space's wiring (§6.4).

### 1.3 The five signals

`ASK` reads, `EMIT` writes, `DESCRIBE` explains, `SIGNAL` sends a message that is not stored, `RESOLVE` fetches by address. Every answer is `MATCHES`, `RECEIPT`, `DESCRIPTION`, `REFUSAL` or the fetched tree. Social DNA adds no signal. It adds trees that these signals carry.

---

## 2 · One example, three trees

This section shows a shape, a flow and views side by side, on one example: a group tracks **tasks**. A task moves through the flow **Delivery**. A **task card** fragment draws one task. A **board** view draws every run of a flow as cards in columns.

### 2.1 The shared conventions

Shapes, flows and views are trees of the same form. The same rules hold in all three:

| Convention | In a shape | In a flow | In a view or fragment |
|---|---|---|---|
| the root symbol says the kind | `SHAPE` | `FLOW` (or `OPERATION`) | `VIEW`, `FRAGMENT` (or `APP`, `SPACE`, `PAGE`) |
| `NAME` is the local name in the bundle | `"Task"` | `"Delivery"` | `"Board"`, `"Task card"` |
| `ANCHOR` is the global name, an IRI. Optional: the default is the bundle's namespace + the name (§3.1) | the class | the flow | the view |
| `HINT` is plain text for people and AI agents | yes | yes | yes |
| `FOR` says what the definition is about | — (a shape is what others are *for*) | the shape its runs are on: `FOR /TASK` | one of four forms (§5.3): `FOR /TASK`, `FOR EACH /TASK`, `FOR FLOW "…"`, `FOR RUN` |
| named children, each with its own `NAME` and anchor | `PROPERTY`, `RELATION` | `STATE`, `TRANSITION`, `PARAM` | `SLOT_OUTLET`, `DEF`, `LOCAL/FIELD` |
| the body | the properties and relations | the states and transitions, then `ON_COMPLETE` | `BODY`: a tree of components |
| reference to another definition | `SHAPE "Comment"` | `/TASK` (a pattern), `@REVIEWER` (a role slot) | `/TASK` (a pattern), `SHOW` (a fragment) |
| a named child from outside | `Task.title` | `Delivery.approve` | `Board` |

Some rules of writing hold everywhere:

- **Symbols** are upper case: `SHAPE`, `STATE`, `EACH`. **Components** in a view body are capitalised: `Card`, `Text`.
- **Names** a person chose are in quotes: `"Task"`, `"in progress"`. **Values** from a fixed list are bare lower-case words: `string`, `accept`, `asc`.
- `/X(…)` is a **pattern** (a Semtrex query). `$x` is a **binding** (a name the scope or the view sets). `@X` is a **role slot**. `<…>` is an address, a hole or a capture.
- A tree is written on one line, `X ( A, B )`, or indented, one child per line. The two are the same tree.

### 2.2 The four trees

The shape. It says what a task is. It has **no status field** (§2.3).

```
SHAPE
  NAME     "Task"
  ANCHOR   <https://coasys.org/sdna/task#Task>
  HINT     "A piece of work the group tracks."
  PROPERTY ( NAME "title", ANCHOR <https://schema.org/name>, TYPE string, REQUIRED )
  PROPERTY ( NAME "pr",    TYPE address )
  PROPERTY ( NAME "due",   TYPE time )
  RELATION ( NAME "assignee", SHAPE "Agent",   ONE )
  RELATION ( NAME "comments", SHAPE "Comment", MANY )
```

The flow. It says how a task moves, and who must agree.

```
FLOW
  NAME   "Delivery"
  FOR    /TASK
  HINT   "From idea to merged work."
  STATE  ( NAME "todo", INITIAL )
  STATE  ( NAME "in progress" )
  STATE  ( NAME "review", REQUIRES /TASK(PR) )
  STATE  ( NAME "done", FINAL )
  TRANSITION ( NAME "start",   FROM "todo",        TO "in progress", BY @MEMBER )
  TRANSITION ( NAME "submit",  FROM "in progress", TO "review",      BY $this/ASSIGNEE )
  TRANSITION ( NAME "approve", FROM "review",      TO "done",
               CONSENSUS ( AT_LEAST 2, OF @REVIEWER ) )
  ON_COMPLETE ( WRITES ( UPDATE ( INSTANCE $this, SET ( DONE_AT $receipt/AT ) ) ) )
```

A fragment. It draws one task. It knows nothing about flows.

```
FRAGMENT
  NAME   "Task card"
  FOR    /TASK
  BODY
    Card (
      Text ( VALUE $this/TITLE, TONE strong ),
      IF ( TEST $this/DUE, THEN ( Text ( VALUE EXPR "'Due ' + date(this.due)" ) ) ),
      ONE ( PATTERN /PROFILE(AGENT=$this/ASSIGNEE, <n: NAME>), Avatar ( NAME <n> ) ) )
```

A view. It draws any flow as a board. It knows nothing about tasks. §5.5 gives it in full.

```
VIEW
  NAME   "Board"
  FOR    FLOW *
  BODY
    Columns (
      EACH ( PATTERN $flow/STATES/<s: STATE>, AS state,        one column per state
        Column ( LABEL $state/NAME,
          EACH ( PATTERN $state/RUNS/<r: RUN>, AS run,         one card per run
            Card ( DRAGGABLE, SHOW ( $run/INSTANCE ), SHOW ( $run ) ) ) ) ) )
```

`SHOW ( $run/INSTANCE )` draws the instance with a fragment whose `FOR` matches it: for a task, "Task card". `SHOW ( $run )` draws the run with a run fragment (`FOR RUN`, §5.3).

### 2.3 The status rule

**An instance's state comes only from its run.** A shape has no status field. The state of a task in "Delivery" is the state of its Delivery run, reduced from signed proposals and votes (§4.5). Nobody writes it.

- A view reads the state as `$run/STATE`, never from the instance.
- A shape SHOULD NOT have a property that copies a flow's state. A bundle validator warns on one. A flow's completion writes may record facts about the end (`DONE_AT`), not the state.
- An instance with no run of a flow is in no state of it. A board shows it as "not started" if it asks for `$flow/UNSTARTED` (§5.4).
- An instance may have runs of several flows, one state in each. It has at most one **open** run of one flow: a run that has not completed. A second `RUN` statement for the same flow and instance while one is open is ignored; the earliest counts.

So a status can never disagree with the votes, and a status write can never skip the consensus. We's `TaskBlock` has a `status` field today (§13.2, item 10).

---

## 3 · Shapes

A shape says what an instance is. It is a pattern with names and types.

![A shape as a tree: the root symbol and each property or relation, with its anchor](figures/sdna-shape.svg)

<p class="cap">Figure 2 · The shape "Task" as a tree. Every symbol has an anchor; a missing one is derived from the namespace.</p>

Every symbol in it has a global anchor (spec.md §3.7, §8.2).

```
SHAPE
  NAME   "Task"
  ANCHOR <https://coasys.org/sdna/task#Task>             the class
  HINT   "A piece of work the group tracks."
  PROPERTY ( NAME "title", ANCHOR <https://schema.org/name>,
             TYPE string, REQUIRED, READ latest, VALIDATE ( MAX_LENGTH 200 ) )
  PROPERTY ( NAME "pr",    TYPE address, RESOLVE_VIA <language> )    anchor derived
  PROPERTY ( NAME "due",   TYPE time )
  RELATION ( NAME "comments", SHAPE "Comment", MANY )
  RELATION ( NAME "assignee", SHAPE "Agent", ONE )
```

| Child | Meaning |
|---|---|
| `NAME` | the local name: in this bundle for the root, in this shape for a property or relation. An alias for the anchor (spec.md §8.2, item 6) |
| `ANCHOR` | optional, on the root and on every `PROPERTY` and `RELATION`. An IRI. The root's anchor is the **class**; a property's or relation's anchor is its **predicate** |
| `PROPERTY` | a value: `TYPE string \| number \| boolean \| time \| address \| tree` |
| `RELATION` | a link to instances of another shape, `ONE` or `MANY`, ordered with `ORDERED` |
| `READ` | the reading rule when several agents wrote a value: `latest`, `mine`, `agreement`, `all` |
| `VALIDATE` | rules a write must pass: `REQUIRED`, `MIN`, `MAX`, `MAX_LENGTH`, `MATCHES <regex>`, `ONE_OF` |
| `RESOLVE_VIA` | the language that holds the value behind an address |
| `HINT` | plain text for people and AI agents |

### 3.1 Anchors

**Default anchors.** An `ANCHOR` may be left out. Then it is derived from the bundle's **namespace** `N` (§11.3) and the names:

| Symbol | Default anchor |
|---|---|
| the root of shape `S` | `N` + `S` |
| property or relation `p` of shape `S` | `N` + `S` + `.` + `p` |

`N` is an IRI that ends in `#` or `/`. Names are used as written; a name that is not a valid IRI fragment is percent-encoded. In the example, with `N = <https://coasys.org/sdna/task#>`, `pr` has the anchor `<https://coasys.org/sdna/task#Task.pr>`. A derived anchor is an ordinary named anchor: once a bundle is published, renaming a symbol changes its anchor unless the new version writes the old one out as `ANCHOR`.

**Matching is per symbol.** Two shapes mean the same thing where their anchors match, and only there. Two shapes with the same root anchor are two readings of one class. Two shapes with different root anchors can still share fields: a `Task` and an `Event` that both give `title` the anchor `<https://schema.org/name>` both read and write the same value. A field with its own anchor belongs to its shape alone. A claim that two different anchors mean the same is a statement with provenance (spec.md §8.2, item 8); a scope MAY accept it.

**Standards.** An anchor may be any IRI: a schema.org term, an ODRL term, a content-addressed anchor that pins one definition. A shape that reuses a public vocabulary is read by everybody who reads that vocabulary.

### 3.2 The instance pattern

Every shape is also a pattern. `/TASK(TITLE, ?PR, ?DUE, *COMMENTS)` finds every Task. The scope reads its symbols as anchors: `TASK` is the root's anchor, `TITLE` the anchor of `title`, and so on. So the pattern matches **by anchors and structure**: a node whose class anchor is the root's, with the required children under their anchors. The scope keeps a **type index** from anchors to the nodes that carry them, so this is a lookup, not a scan.

There is **no marker** on the data: no flag, no bundle version, no type tag beyond the anchors themselves. Two versions of a shape find the same data if its structure fits. Two bundles that share anchors find each other's data.

**Validation is the scope's.** `VALIDATE` is checked on every EMIT. A view can read it to build a form (§5.12), but the scope is the check.

---

## 4 · Flows and operations

A flow says how an instance moves. It is a state machine. §2.2 shows a short "Delivery"; this section gives it in full.

![A flow as a state graph: states, transitions, consensus, and the receipt with the completion writes](figures/sdna-flow.svg)

<p class="cap">Figure 3 · The flow "Delivery" as a state graph. Moves write nothing. At a FINAL state, anyone mints the receipt, and the completion writes land with it.</p>

Its guards and consensus rules are patterns over the scope. A flow writes **only at the end**: its steps write nothing, and its completion carries `ON_COMPLETE WRITES`, the ordinary instance writes that land when it is done. They land together with a **flow receipt**, which any agent may mint once the flow's rules hold (§4.6). An **operation** is a flow with one step (§4.7).

### 4.1 The definition

```
FLOW
  NAME         "Delivery"
  FOR          /TASK                      the instances it runs on
  HINT         "From idea to merged work."
  STATE ( NAME "todo",        INITIAL )
  STATE ( NAME "in progress" )
  STATE ( NAME "review",      REQUIRES /TASK(PR) )
  STATE ( NAME "done",        FINAL )
  STATE ( NAME "dropped",     FINAL )
  TRANSITION ( NAME "start",   FROM "todo",        TO "in progress", BY @MEMBER )
  TRANSITION ( NAME "submit",  FROM "in progress", TO "review",      BY $this/ASSIGNEE )
  TRANSITION ( NAME "approve", FROM "review",      TO "done",
               CONSENSUS ( AT_LEAST 2, OF @REVIEWER ) )
  TRANSITION ( NAME "drop",    FROM *,             TO "dropped",
               CONSENSUS ( ALL_OF ( AT_LEAST 1, OF @LEAD ), NO_VETO ( OF @MEMBER ) ) )
  ON_COMPLETE ( STATE "done",
               WRITES ( UPDATE ( INSTANCE $this, SET ( DONE_AT $receipt/AT ) ),
                        CREATE ( SHAPE "Changelog", TEXT $param/text, ON $this ) ) )
```

| Part | Meaning |
|---|---|
| `STATE` | a state. One is `INITIAL`. `FINAL` states have no way out |
| `REQUIRES` on a state | a guard: the instance must match this pattern to enter the state |
| `TRANSITION` | an allowed move with a `NAME`, `FROM` (a state or `*`) and `TO`. It writes nothing |
| `BY` | who may propose the move |
| `GUARD` on a transition | a pattern over the scope that must match when the move is taken |
| `PARAM` on a transition | a value the proposer gives: `PARAM ( NAME, TYPE, ?REQUIRED )`. Read as `$param/<name>`. Voters vote on the proposal with its parameters |
| `CONSENSUS` | who must agree before the move is taken. No `CONSENSUS`: the proposal alone takes it |
| `ON_COMPLETE` | the writes that land with the receipt when the run reaches a `FINAL` state, optionally only a named one (§4.6) |

Every `STATE` and `TRANSITION` has an anchor, like a property of a shape. The default is the bundle's namespace + flow + `.` + name: `N` + `Delivery.approve` (§3.1). A flow has no status field to write, and a shape needs none: the state of an instance is the state of its run (§2.3).

### 4.2 Requirements and guards

A requirement is a Semtrex pattern. It is run against the scope with these names bound:

| Name | Bound to |
|---|---|
| `$this` | the instance the run is on |
| `$run` | the run tree (a name for reading it; a run authors nothing) |
| `$self` | the agent who proposes, votes or mints |
| `$param` | the parameters of the proposals the run took |
| `$scope` | the scope |
| `$receipt` | the receipt being minted (in `ON_COMPLETE WRITES` only): `$receipt/AT`, `$receipt/STATE` |

```
REQUIRES /TASK(PR)                                         the task has a PR link
GUARD    $this/COMMENTS/COMMENT{by:@REVIEWER}              a reviewer commented
GUARD    NONE $scope/%RUN(FLOW="Delivery", INSTANCE/TASK(PARENT=$this), ~STATE="done")
                                                           no subtask whose run is not done
GUARD    $this/PR{level>=verified}                         the PR link is verified
```

`NONE p` holds when `p` has no match. `ALL ( p, q )` and `ANY ( p, q )` combine guards. `BY @MEMBER` is `GUARD $self{by:@MEMBER}`.

A guard is checked when a proposal is made **and** when the run is reduced (§4.5). If the instance stops matching before the consensus is met, the move is not taken.

### 4.3 Votes are signed statements

A run is filled with statements. Each is a tree with its author's provenance:

```
PROPOSAL ( RUN <run-1>, TRANSITION "approve", ?PARAMS, ?RATIONALE "…" )  {by:did:carol, at:T1, level:signed}
VOTE     ( PROPOSAL <p-1>, VALUE accept )                                {by:did:alice, at:T2, level:signed}
VOTE     ( PROPOSAL <p-1>, VALUE reject )                                {by:did:dan,   at:T3, level:signed}
```

- `VALUE` is `accept`, `reject`, `abstain` or `withdrawn`.
- The proposal is also an `accept` vote by the proposer.
- An agent's last vote on a proposal counts. `withdrawn` takes a vote back.
- Only votes at level `signed` or higher count, unless the flow says `MIN_LEVEL hosted`.
- Votes are never deleted, like grants. The run is reduced from all of them.

### 4.4 Consensus rules

A consensus rule is a test over the votes on one proposal. Each form is a short name for a Semtrex count. `V` stands for the votes on the proposal: `$run/PROPOSAL(ID=$p)/VOTE`.

| Form | Meaning | As a pattern count |
|---|---|---|
| `AT_LEAST n, OF who` | quorum: n distinct agents of `who` accept | `count( V(VALUE=accept){by:who, distinct:by} ) >= n` |
| `RATIO r, OF who` | a share of `who` accepts | `count(accept by who) >= r × holders(who)` |
| `MAJORITY, OF who` | more of `who` accept than reject | `count(accept by who) > count(reject by who)` |
| `EVERY, OF who` | every holder of `who` accepts | `count(accept by who) = holders(who)` |
| `NO_VETO ( OF who )` | nobody in `who` rejects | `NONE V(VALUE=reject){by:who}` |
| `ALL_OF ( r1, r2 … )` | every rule holds | and |
| `ANY_OF ( r1, r2 … )` | one rule holds | or |

`who` is a role slot (`@REVIEWER`), `@MEMBER`, an agent (`"did:…"`), `$this/ASSIGNEE`, or a pattern that captures agents.

**Who counts, and when.** A vote counts only if its author matched `who` **at the time of the vote** (§6.3). A reviewer whose grant is revoked after voting: the vote still counts. An agent granted the role after voting: a new vote counts. `holders(who)`, for `RATIO` and `EVERY`, is taken at the time the rule is tested, at each vote in time order (§4.5).

```
CONSENSUS ( ALL_OF ( AT_LEAST 2, OF @REVIEWER ), NO_VETO ( OF @LEAD ) )
CONSENSUS ( RATIO 0.67, OF @MEMBER )
MIN_LEVEL verified
```

### 4.5 Runs, and how a run is reduced

A **run** is a flow on one instance, filled with statements from many agents. No agent owns it, and it authors nothing. Every peer reduces it from the statements it holds. Two peers with the same statements MUST get the same state.

```
RUN                                         {by:did:carol, at:T0}
  FLOW     <Delivery>
  INSTANCE <task-1>
  PROPOSAL ( ID p-0, TRANSITION "start" )   {by:did:carol, at:T0}
  PROPOSAL ( ID p-1, TRANSITION "submit" )  {by:did:carol, at:T1}
  PROPOSAL ( ID p-2, TRANSITION "approve", PARAMS ( TEXT "…" ) ) {by:did:carol, at:T2}
    VOTE ( VALUE accept )                   {by:did:alice, at:T3}
    VOTE ( VALUE accept )                   {by:did:bob,   at:T4}
```

Reduction:

1. Start in the `INITIAL` state, at the time of the `RUN` statement.
2. In the current state `S`, take every proposal whose transition has `FROM S` (or `FROM *`).
3. For each, find the **time it is met**: the time of the earliest vote after which its guards match and its consensus rule holds over the votes up to that time.
4. Take the proposal that is met earliest. Ties: by time, then by target state name, then by proposal ID.
5. Move to its `TO` state. A used proposal is not used again.
6. Repeat from step 2, with times after the move only.
7. Stop when no proposal is met. That state is the **state of the run**.

The state is never stored. If a vote is withdrawn before completion, the run can move back. Moves write nothing, so nothing is undone. When the state is `FINAL`, the run is **ready to complete**: anyone may mint its receipt (§4.6).

```
EMIT ( CREATE ( RUN ( FLOW "Delivery", INSTANCE <task-1> ) ) )             → RECEIPT ( ID <run-1> )
EMIT ( PROPOSE ( RUN <run-1>, TRANSITION "approve", ?PARAMS, ?RATIONALE ) ) → RECEIPT ( ID <p-2> )
EMIT ( VOTE ( PROPOSAL <p-2>, VALUE accept ) )                             → RECEIPT
```

Each is a write. The policy judges it first (§7.4), then the flow: `wrong-state` (no such move from the current state) or `requires` (a `BY`, `GUARD` or `REQUIRES` does not match; `WHAT` points to the pattern). A vote from an agent who does not match `who` is **not** refused. It is stored and does not count (§9.2 shows it as `COUNTS ( NO )`).

### 4.6 Completion: the flow receipt

The receipt is the anchor of a finished run. It is a statement like any other, and **its author is whoever minted it**:

```
EMIT ( COMPLETE ( RUN <run-1> ) )
→ RECEIPT ( ID <receipt-1> )

FLOW_RECEIPT                                       {by:did:bob, at:T5, level:signed}
  RUN      <run-1>
  FLOW     <Delivery>, DNA <hash of the flow definition>
  STATE    "done"                                  reduced by the minter, checked by every reader
  EVIDENCE ( *<proposal>, *<vote> )                the signed statements the reduction used
UPDATE ( INSTANCE <task-1>, SET ( DONE_AT T5 ) )   {by:did:bob, at:T5, DERIVED_FROM <receipt-1>}
CREATE ( SHAPE "Changelog", TEXT "…", ON <task-1> ) {by:did:bob, at:T5, DERIVED_FROM <receipt-1>}
```

Rules:

- **Anyone may mint.** Once the run is ready to complete, any agent may write `COMPLETE`. The minter does not need to have voted. `/CAN` offers it (§9.2).
- **One batch, one author.** The receipt and every `ON_COMPLETE` write are one batch, all or nothing, authored and signed by the minter. Each write carries `DERIVED_FROM <receipt>`. The writes are the flow's `ON_COMPLETE WRITES` with the holes filled from `$this`, the proposals' `$param`s and `$receipt`. The minter chooses nothing else.
- **Judged for the minter.** The policy judges each completion write as if the minter had made it alone, at the receipt's time, like any operation write (§4.7). A minter whom the policy does not allow a write cannot complete the run; somebody it does allow can. Minting the receipt itself is the action `F.complete` (§7.2). Letting the completion writes stand on the flow's authority instead is open (§4.9).
- **Readers check it.** A receipt counts only if a reader, refolding its `EVIDENCE` under the flow definition the reader holds, reaches the receipt's `STATE` at or before the receipt's time, and the batch's writes are exactly the `ON_COMPLETE WRITES` with those holes. A write whose `DERIVED_FROM` names a receipt that does not count does not count either. A write with no receipt is an ordinary write.
- **At most one counted receipt per run.** Two agents may mint at the same time. Every receipt that passes the check is valid, but only one **counts**: the one with the lowest content address. The writes of the other receipts do not count. Every reader picks the same one without coordination.
- **A ratchet.** A counted receipt stays counted. A vote withdrawn after completion moves the live reduction, not the receipt. Undoing a completion is a new write.
- **No governance writes.** `ON_COMPLETE WRITES` MUST NOT write an instance of a core shape (`core:Role`, `core:RoleGrant`, `core:Policy`, `core:Wiring`, §6.1). A bundle validator refuses it; the scope refuses the batch again, by anchor.
- **Closed list.** `ON_COMPLETE WRITES` may only touch `$this`, its relations, and new instances.

There is no derived statement and no run author anywhere: every statement in a space is signed by an agent.

### 4.7 Operations: flows with one step

An **operation** is a flow with no states and one step. It is a named set of writes:

```
OPERATION
  NAME   "Vote in poll"
  FOR    /POLL
  PARAM  ( NAME "option", TYPE address, REQUIRED )
  BY     @MEMBER
  GUARD  $this/OPTION(ID=$param/option)
  WRITES (
    DELETE ( %POLL_VOTE(POLL=$this){by:$self} ),
    CREATE ( SHAPE "PollVote", POLL $this, OPTION $param/option ) )
```

`OPERATION … WRITES` is short for a `FLOW` with one transition from `INITIAL` to `FINAL` and `ON_COMPLETE WRITES` equal to `WRITES`.

- **No consensus (the default).** Running it is proposing and completing at once: the runner mints the receipt and the writes in one batch, as its author.

  ```
  EMIT ( RUN ( OPERATION "Vote in poll", ON <poll-1>, PARAMS ( OPTION <o> ) ) )
  → RECEIPT ( ID <receipt> )
  ```

- **With `CONSENSUS`.** The operation becomes *propose → votes → anyone completes*: running it writes a `PROPOSAL`; the votes come in; once the rule holds, anyone may `COMPLETE` it (§4.6).
- Each write is judged by the policy as if the runner (or the minter) had made it alone (We: [space-policy.md, "Operations and the write check"](https://github.com/coasys/we/blob/dev/docs/architecture/space-policy.md)). An operation can do nothing its caller could not do one write at a time.

We's declared operations map 1:1 to operations (§13.2).

### 4.8 Worked example: a decision with a veto

```
FLOW
  NAME "Decision"
  FOR  /PROPOSAL_DOC
  STATE ( NAME "draft", INITIAL )
  STATE ( NAME "open",  REQUIRES /PROPOSAL_DOC(TEXT, SUMMARY) )
  STATE ( NAME "adopted", FINAL )
  STATE ( NAME "rejected", FINAL )
  TRANSITION ( NAME "open",   FROM "draft", TO "open", BY $this{by:^} )
  TRANSITION ( NAME "adopt",  FROM "open",  TO "adopted",
               CONSENSUS ( ALL_OF ( RATIO 0.5, OF @MEMBER ), NO_VETO ( OF @STEWARD ) ) )
  TRANSITION ( NAME "reject", FROM "open",  TO "rejected",
               CONSENSUS ( ANY_OF ( MAJORITY, OF @MEMBER ), ( AT_LEAST 1, OF @STEWARD ) ) )
  ON_COMPLETE ( STATE "adopted",
               WRITES ( UPDATE ( INSTANCE $this, SET ( ADOPTED_AT $receipt/AT ) ) ) )
```

`$this{by:^}` means: the author of the instance. A space has 6 members. Erin holds `steward`. Alice opens the document on Monday.

1. On Monday Alice proposes "adopt". By Tuesday, 3 members accept: half of 6. The steward has not rejected, so "adopt" is met at the third vote. The run is ready to complete.
2. Dan, who did not vote, opens the document on Wednesday. `/CAN` offers him "complete". He mints the receipt; `ADOPTED_AT` is written by Dan, `DERIVED_FROM` the receipt. Any reader refolds the votes in the receipt and gets "adopted".
3. Suppose instead Erin rejects "adopt" on Monday evening, before the third vote. `NO_VETO` fails, and "adopt" is not met.
4. Erin proposes "reject". It is met at once (`AT_LEAST 1, OF @STEWARD`). Anyone may complete the run in "rejected". It has no `ON_COMPLETE` writes, so the receipt alone records it.
5. Suppose Erin's `steward` grant was revoked on Monday at noon, before her reject. Her reject then does not count as a steward's, and "adopt" is met on Tuesday.

### 4.9 Flows: still to design

- **Deadlines.** No time windows. A vote that closes or a proposal that expires has no form. Options: a role held until a time; a clock statement the reduction reads; leave it to hosts.
- **A run that moves back after completion.** The receipt is a ratchet (§4.6). Should a later reduction that leaves the `FINAL` state ever weaken a counted receipt, or only allow a new, explicit undo?
- **Duplicate receipts.** This draft settles it with "lowest content address counts". Open: whether the losing minter's writes should be cleaned up, and how a host shows two receipts.
- **Completion writes on the flow's authority.** This draft judges each completion write for the minter (simpler: one rule for every write). The alternative: once the consensus holds, `F.complete` alone allows the completion writes, even ones the minter could not make alone. It is stronger, and it lets a flow do what no single member may.

---

## 5 · Views and templates

A view is a tree that says what to draw, which data fills it, and which actions it offers. The host draws it with its components. A view holds no rule: what a person may do comes from `/CAN` (§9). This section covers every part of a template.

### 5.1 The view tree

```
VIEW
  NAME        "Board"
  HINT        "Any flow as columns: one per state, one card per run."
  ICON        "kanban"
  FORMAT      1
  FOR         FLOW *
  SLOT        "main"
  NEEDS ( COMPONENT "Columns", COMPONENT "Card", PROFILE "notify" )
  BODY
    …
```

| Child | Meaning |
|---|---|
| the root symbol | the **level**: `APP`, `SPACE`, `VIEW`, `FRAGMENT` or `PAGE` (§5.2). Draft 3.3 wrote it as `ROLE`; it is the root symbol now, like `SHAPE` and `FLOW`, and the word "role" is kept for roles (§6) |
| `NAME`, `ANCHOR`, `HINT` | as for every definition (§2.1) |
| `FORMAT` | the view format version. A reader checks it first |
| `FOR` | what the view or fragment shows: one of the four forms of §5.3 |
| `SLOT` | where it may go: a slot that the parent level declares |
| `NEEDS` | components, profiles and functions it uses (§5.10) |
| `BODY` | the node tree |

### 5.2 Levels and slots

![The view levels nest: app, space, view, fragment, and the four FOR forms](figures/sdna-view-levels.svg)

<p class="cap">Figure 4 · The levels of a view tree, and what each FOR form binds.</p>

The levels nest:

```
APP ( BODY ( …, SPACE_OUTLET ) )                   the chrome around all spaces
  SPACE ( BODY ( …, SLOT_OUTLET "main", SLOT_OUTLET "side" ) )   the layout of one space
    VIEW ( SLOT "main", FOR FLOW *, BODY … )        fills one slot of a space
      FRAGMENT ( FOR /TASK, BODY … )               a small part; nests anywhere
PAGE                                                a page of an app, outside any space
```

- A level declares slots with `SLOT_OUTLET ( NAME "main", ?ACCEPTS <FOR form> )`.
- A view fits a slot if its `SLOT` names it and its `FOR` fits `ACCEPTS`.
- A host may also fill a slot of its own with `OUTLET ( ANCHOR "call-controls" )`. The view only names the anchor.
- **Display choice.** A bundle installed in an app says whether its space template renders every space (`DISPLAY ours`) or each space keeps its own (`DISPLAY theirs`).

### 5.3 FOR: the four forms

`FOR` says what a view or fragment is about. It has four forms. Each form binds names that the body reads.

| Form | Level | Shows | Binds |
|---|---|---|---|
| `FOR /TASK` | `FRAGMENT` | one instance that matches the pattern | `$this`: the instance |
| `FOR EACH /TASK` | `VIEW` | the set of instances that match | `$all`: the matches, live |
| `FOR FLOW "Delivery"`, `FOR FLOW *` | `VIEW` | the runs of one flow, or of any flow | `$flow`: the flow, with its states and runs (§5.4) |
| `FOR RUN`, `FOR RUN "Delivery"` | `FRAGMENT` | one run: its state, votes and open moves | `$run`: the run (§5.4) |

Every form also binds `$self` (the agent viewing) and `$scope` (the space on screen).

- **A fragment is for one thing.** `FOR /TASK` and `FOR RUN` are fragments. A host can put one wherever such a thing is drawn.
- **A view is for a set.** `FOR EACH` and `FOR FLOW` are views. They fill a slot of a space.
- **`FOR FLOW *` is generic.** It works for every flow in the space, from any bundle. The host asks which flow to show, or the slot gives it: `SLOT_OUTLET ( NAME "main", ACCEPTS FLOW "Delivery" )`.
- **`SHOW ( <node>, ?FRAGMENT "name" )`** draws a node with a fragment. Without `FRAGMENT`, the host picks an installed fragment whose `FOR` matches the node: a `FOR /TASK` fragment for a task, a `FOR RUN` fragment for a run. If none matches, the host draws the node's `NAME` or title.

### 5.4 Views for flows

A view `FOR FLOW` reads a flow and its runs through bindings. Every binding is a derived tree. The scope computes it from the flow definition and the signed statements of the runs. Nothing in it is stored, and it updates live.

| Binding | Is |
|---|---|
| `$flow/NAME`, `$flow/HINT` | the flow's name and hint |
| `$flow/STATES/STATE` | the states, in the order the flow declares them. Each has `NAME`, and `INITIAL` or `FINAL` if set |
| `$flow/STATES/STATE/RUNS/RUN` | the open runs whose state is that state, and completed runs in a `FINAL` state |
| `$flow/TRANSITIONS/TRANSITION` | the transitions, with `NAME`, `FROM`, `TO` |
| `$flow/UNSTARTED` | the instances that match the flow's `FOR` and have no run of it |
| `$run/STATE` | the state of the run, reduced (§4.5) |
| `$run/SINCE` | the time the run entered that state |
| `$run/INSTANCE` | the instance the run is on |
| `$run/OPEN/PROPOSAL` | the proposals that are not yet met, each with `TRANSITION`, `TO`, `BY` and `TALLY ( ACCEPT, REJECT, NEED )` |
| `$run/READY` | present when the run is ready to complete (§4.6) |
| `$run/RECEIPT` | the counted flow receipt, once there is one |
| `$run/CAN` | short for `/CAN(AT=$run)`: the caller's actions on the run (§9.2) |

A run fragment (`FOR RUN`) gets `$run` and nothing else. It shows the state, the votes and the open moves of one run:

```
FRAGMENT
  NAME   "Run status"
  FOR    RUN
  BODY
    Row (
      Badge ( LABEL $run/STATE ),
      EACH ( PATTERN $run/OPEN/<p: PROPOSAL>, AS p,
        Text ( VALUE EXPR "p.transition + ' ' + p.tally.accept + ' of ' + p.tally.need" ) ),
      EACH ( PATTERN $run/CAN/<a: ACTION(KIND={"vote","complete"})>, AS a,
        Button ( LABEL <a/LABEL>, ON ( EVENT click, DO ( SEND <a/OP>, FILL ( value accept ) ) ) ) ) )
```

**Moves come from `/CAN`, with a target.** For a run, `/CAN` gives one entry per transition out of the current state: an `ACTION` if the caller may take it, or a `CLOSED` with its reason if not. Each entry carries `TO`, the target state. The entry's `KIND` says what the move is for this caller now:

| The run, for this transition | Entry |
|---|---|
| the instance has no run of the flow yet (`/CAN` asked at the instance) | `ACTION ( KIND start, TO <the INITIAL state> )` |
| no open proposal | `ACTION ( KIND propose )` |
| an open proposal, and the caller has not voted | `ACTION ( KIND vote )` |
| the caller may not take it | `CLOSED ( TO, REASON ( KIND … ) )`: `wrong-state`, `requires`, `not-permitted`, `unwired` … (§9.2) |

`FILL` gives values for holes. A hole the `OP` does not have is ignored, so `FILL ( value accept )` is harmless on a `propose`.

### 5.5 Worked example: a board for any flow

![The board example: flow states become columns, runs become cards, a drag asks /CAN and sends the EMIT](figures/sdna-board.svg)

<p class="cap">Figure 5 · The board. Columns come from the flow's states. Cards are runs. A drop asks /CAN for a move to that column.</p>

The view knows no shape and no flow. It reads both through `$flow`:

```
VIEW
  NAME   "Board"
  HINT   "Any flow as columns: one per state, one card per run."
  FOR    FLOW *
  SLOT   "main"
  NEEDS  ( COMPONENT "Columns", COMPONENT "Card", PROFILE "notify" )
  BODY
    Columns (
      IF ( TEST $flow/UNSTARTED,
           THEN ( Column ( LABEL "not started",
                    EACH ( PATTERN $flow/UNSTARTED/<i>, AS item,
                      Card ( DRAGGABLE ( ITEM $item ), SHOW ( $item ) ) ) ) ) ),
      EACH ( PATTERN $flow/STATES/<s: STATE>, AS state,
        Column ( KEY $state/NAME, LABEL $state/NAME,
          DROP_OK ( TEST /CAN(AT=$drag/item, ACTION(TO=$state/NAME)) ),
          ON ( EVENT drop,
            DO ( PICK ( PATTERN /CAN(AT=$drag/item, <a: ACTION(TO=$state/NAME)>),
                   THEN ( SEND <a/OP>, FILL ( value accept ) ),
                   ELSE ( PICK ( PATTERN /CAN(AT=$drag/item, <c: CLOSED(TO=$state/NAME)>),
                            THEN ( CALL ( PROFILE notify, NAME show,
                                          ARGS ( REASON <c/REASON> ) ) ) ) ) ) ) ),
          EACH ( PATTERN $state/RUNS/<r: RUN>, AS run,
                 ENVELOPE ( ORDER ( SINCE desc ) ),
            Card ( KEY $run/ID, DRAGGABLE ( ITEM $run ),
              SHOW ( $run/INSTANCE ),
              SHOW ( $run ) ) ) ) ) )
```

What each part does:

1. **Columns come from the flow's states.** `EACH $flow/STATES/STATE` gives one column per state, in the flow's order. A flow with five states gives five columns. An optional "not started" column holds `$flow/UNSTARTED`.
2. **Cards are runs, grouped by state.** `EACH $state/RUNS/RUN` gives the runs in that state. The state is the run's (§2.3): the view never reads a status field.
3. **Each card renders the instance's fragment.** `SHOW ( $run/INSTANCE )` draws the task with "Task card" (§2.2). `SHOW ( $run )` adds the run fragment of §5.4: open proposals, tallies, vote and complete buttons. For a flow over another shape, the card draws that shape's fragment.
4. **Dragging a card sends the move `/CAN` offers.** `DRAGGABLE ( ITEM … )` makes the card draggable and binds `$drag/item` while it is dragged. `DROP_OK` lights the columns `/CAN` has an `ACTION` for. On `drop`, `PICK` takes the `ACTION` whose `TO` is the column, and `SEND` emits its `OP`. That `OP` is a `start`, a `propose` or a `vote` (§5.4). The view builds no write itself.
5. **A closed move shows its reason.** If there is no `ACTION` to that column, `PICK` takes the `CLOSED` entry for it and the host shows its `REASON` in its own words, for example "needs a PR link" (`requires`, `MISSING /TASK(PR)`) or "only reviewers can approve" (`not-permitted`). A column with no transition from the card's state has neither, and the drop does nothing.
6. **The card moves only when the run moves.** A `propose` with a consensus rule does not move the card: the run stays in its state, and the run fragment shows "approve 1 of 2". The card moves when the scope reduces the run to the new state. Every `LIVE` read sees it at once.

Dragging the card of `<task-1>` from "review" to "done", for Alice, a reviewer, with Carol's proposal open:

```
ASK  /CAN(AT=<run-1>, ACTION(TO="done"))
→    ACTION ( NAME "Delivery.approve.vote", KIND vote, TO "done",
              OP EMIT ( VOTE ( PROPOSAL <p-2>, VALUE ?value ) ), COUNTS ( YES, ACCEPT 1, NEED 2 ) )
EMIT ( VOTE ( PROPOSAL <p-2>, VALUE accept ) )                 → RECEIPT
```

The same drag for Dan, who is a member but not a reviewer, is open with `COUNTS ( NO )` (§9.5). A view may refuse the drop when `COUNTS` is `NO`, by testing `ACTION(TO=$state/NAME, COUNTS(YES))` in `DROP_OK` and `PICK`. The same drag from "todo" straight to "done" is `CLOSED ( TO "done", REASON ( KIND wrong-state ) )`.

### 5.6 Nodes

A node of the body is a tree:

```
Card ( KEY $task/ID, PROP ( TONE "muted" ), PROP ( GAP 2 ),
       SLOT_FILL ( NAME "header", Text ( VALUE <TITLE> ) ),
       Text ( VALUE "Due " ), Text ( VALUE <DUE> ) )
```

- The symbol is the component (`Card`, `Text`, `Button`).
- `PROP ( NAME value )` sets a prop. A value is a literal, a hole `<X>` (from the current match), an expression (§5.8) or a `DO` (§5.9).
- `SLOT_FILL` puts content in a named slot of the component.
- `KEY` names the node among its siblings. `ID` names it in the tree.
- `DEF ( NAME "taskCard", … )` at the root, and `REF "taskCard"` where it is used: a shape used more than once.

### 5.7 Data binding: ASK and LIVE

Every data read in a view is a Semtrex pattern that the host sends as an `ASK` with `LIVE`. The view never names a backend.

```
EACH ( PATTERN /TASK(<t: TITLE>, ?<d: DUE>){by:@MEMBER},
       AS task,
       ENVELOPE ( ORDER ( DUE asc ), LIMIT 50 ),
       Card ( Text ( VALUE <t> ) ) )

ONE  ( PATTERN /PROFILE(AGENT=$task/AUTHOR, <n: NAME>), AS author,
       Text ( VALUE <n> ) )
```

| Template need | In trees |
|---|---|
| a list of records | `EACH ( PATTERN …, AS name, … )` = `ASK ( PATTERN …, LIVE )` |
| one record | `ONE ( PATTERN …, AS name )` |
| where / conditions | the pattern: values `X="v"`, sets `X={…}`, ranges `X>=5`, `~( … )`, `X~"text"` |
| order, limit, offset | `ENVELOPE ( ORDER ( KEY dir ), LIMIT n, OFFSET n )` |
| include related records | nested captures in the pattern: `/TASK(<t: TITLE>, *<c: COMMENTS/COMMENT>)` |
| select fields | the captures are the selection |
| several shapes at once | `A\|B` in the pattern |
| walk a relation, transitive, levels, per anchor | `%` walk; `ENVELOPE ( DEPTH n, PER_ANCHOR n )` |
| counts, order by count | `ENVELOPE ( COUNT <capture> )`; `ORDER ( COUNT(c) desc )` with `LIMIT` |
| live | `LIVE` (default in a view). The host sends `CANCEL` when the node is gone |
| who wrote it | provenance clauses `{by:…}`, `{level>=…}`, `{at…}` |
| profile of a person | `ONE /PROFILE(AGENT=…)` to that agent's public scope |
| a query used by several nodes | `ASK ( NAME "tasks", PATTERN … )` on a node; read it as `$tasks` below |
| a query whose inputs are not known yet | if a hole in the pattern is unbound, the ASK is not sent; the result is empty |
| a backend that cannot answer | the scope answers `REFUSAL ( KIND not-supported, WHAT … )`; the view shows its `EMPTY` or `ERROR` child |

`EACH` binds, per match: `AS`, `$index`, `$prev`. `EACH` and `ONE` can carry `EMPTY ( … )`, `LOADING ( … )` and `ERROR ( … )` children.

### 5.8 Expressions and conditions

An expression computes a value for a prop. It is total and inert: it cannot write, call an action, or loop forever.

```
PROP ( LABEL EXPR "task.title + ' (' + count(task.comments) + ')'" )
IF ( TEST <pattern or EXPR>, THEN ( … ), ELSE ( … ) )
```

- `IF ( TEST /CAN(AT=$task, ACTION(NAME="Task.edit")) … )`: a test can be a pattern. It holds if the pattern has a match. This is how a view says "only if I may edit".
- Names: `$self` (the agent viewing), `$scope` (the space on screen), the `AS` names, `$local` (§5.12), and in a handler `$event` and `$result`.
- Functions: the core library (text, numbers, time, lists) every host has. Other functions are a `NEEDS FUNCTION` (§5.10).
- A failing expression gives no value. The node draws its fallback.

### 5.9 Actions: DO

An event prop runs a `DO` list when a person acts:

```
Button ( LABEL <a/LABEL>,
         ON ( EVENT click,
              DO ( SEND <a/OP>, FILL ( value accept ),
                   THEN ( SET_LOCAL ( NAME "voted", VALUE true ) ),
                   ELSE ( SET_LOCAL ( NAME "error", VALUE $result/MESSAGE ) ) ) ) )
```

| `DO` step | Meaning |
|---|---|
| `SEND <op>` | send an `OP` from `/CAN`, with `FILL` for its holes. This is the only way a view writes to the scope |
| `THEN`, `ELSE`, `FINALLY` | run after a `RECEIPT`, a `REFUSAL`, or either. `$result` is the answer |
| `SIGNAL <tree>` | send a SIGNAL (presence, typing), from the profile `presence` |
| `CALL ( PROFILE …, NAME …, ARGS … )` | call a host action from a profile: navigate, open a panel, set the theme (§5.10) |
| `SET_LOCAL`, `TOGGLE_LOCAL`, `TOGGLE_IN`, `TOUCH`, `RESET_LOCAL`, `CALL_LOCAL` | change local state (§5.12) |
| `IF ( TEST, THEN, ELSE )` | choose a step when the event fires |
| `PICK ( PATTERN, THEN, ELSE )` | take the first match of a pattern, with its captures. `THEN` runs if there is one, `ELSE` if not. Used to find the `/CAN` entry for a drop (§5.5) |

Two props serve drag and drop: `DRAGGABLE ( ITEM <node> )` on the thing dragged binds `$drag/item`; `DROP_OK ( TEST … )` on a target says where it may be dropped. The drop is an `EVENT drop`.

Where actions come from:

```
EACH ( PATTERN /CAN(AT=$task, *<a: ACTION(KIND={"vote","propose","complete"})>), AS a,
       Button ( LABEL <a/LABEL>, ON ( EVENT click, DO ( SEND <a/OP> ) ) ) )
```

- Create, edit and delete of a record, operations, flow starts, moves, votes and completions all come as `ACTION`s of `/CAN`. A view picks the ones it wants and decides how to show them.
- A view MAY build an EMIT itself, but the scope checks it like any other. The view then loses the reasons and the live update. A validator SHOULD warn.

### 5.10 Components, catalogs and profiles

A view names what it uses. The bundle's `NEEDS` (§11.4) lists it with addresses.

| Kind | Example | How it is named |
|---|---|---|
| core component | `Column`, `Row`, `Grid`, `Card`, `Button`, `Text`, `Input`, `Select`, `Icon` | by name. Every host has the core catalog. No address needed |
| extension component | `Columns` (a kanban), `Calendar` | `COMPONENT ( NAME, ADDRESS <component language>:<cid>, ?FALLBACK "Column" )` |
| part of a module | `Board.lane` with inputs | `PART ( COMPONENT "Board", NAME "lane", INPUT ( … ) )` |
| host profile | `navigation`, `view-state`, `layout`, `presence`, `identity`, `space-settings`, `appearance` | `PROFILE ( NAME, VERSION )`. Members are read in expressions and called with `CALL` |
| host function | `calendarMonth` | `FUNCTION ( NAME, CATALOG <address> )` |

A component is published to a **component language**. Its address is how a host that lacks it gets it. A host that has a component of that name built in may use its own.

### 5.11 Routes, surfaces and panels

```
ROUTES (
  ROUTE ( PATH "",           REDIRECT "board" ),
  ROUTE ( PATH "board",      KEEP_ALIVE, BODY ( … ) ),
  ROUTE ( PATH "task/:id",   BODY ( ONE ( PATTERN /TASK(ID=$param/id), … ) ) ) )
ROUTE_OUTLET
SURFACE ( AS pane, … )                     a sheet, pane or dialog that the host draws
PANEL   ( LANE inspector, WIDTH 320, … )   a suggestion; the host decides where it docks
```

Paths are relative to the view's place. `$param` holds the route parameters. Moving is `CALL ( PROFILE navigation, NAME go, ARGS ( PATH … ) )`.

### 5.12 Local state and forms

A view's own memory is a `LOCAL` tree on a node. It is never stored in the scope.

```
LOCAL (
  FIELD ( NAME "draft",   TYPE string, INITIAL "", VALIDATE ( REQUIRED, MAX_LENGTH 200 ) ),
  FIELD ( NAME "filter",  TYPE string, INITIAL "", SYNC_PARAM "q" ),
  FIELD ( NAME "folded",  TYPE boolean, INITIAL false, PERSIST "board.folded" ) )
```

- `SYNC_PARAM` mirrors a field in the address. `PERSIST` keeps it on the device.
- **Forms from shapes.** A field can take its rules from a shape: `FIELD ( NAME "title", FROM <Task.title> )`. Its type and `VALIDATE` come from the shape, so the form and the scope check the same rules.
- **Forms from `/CAN`.** An `OP`'s holes and `PARAMS` are the fields a form needs. A host can draw a form for any `ACTION` with no view.
- Readers: `error(field)`, `valid(field)`, `touched(field)`, `form_valid()`.

### 5.13 Style and motion

```
Card ( THEME ( TONE calm ), STYLE ( BORDER_RADIUS 12 ), … )
ANIMATE ( TEST $local/open, ENTER reveal, EXIT fade, … )
```

- `THEME` on a node scopes theme parameters to its subtree. The vocabulary is the core catalog's. Which theme fills them is not the view's choice (§10).
- A view can name a theme it was designed for (`THEME_REF <address>`). It is a suggestion, never a setting.
- `STYLE` is an escape hatch. A host MAY ignore it.

### 5.14 Safety

A view must be safe to install from a stranger. These rules hold in every host:

1. **Grants.** A view can reach only the profiles and components it was granted at install. What it was not granted is **absent**: a read gives no value, a call does nothing. No error tells it that something exists.
2. **Gestures.** A `SEND` or a `CALL` that writes or leaves the device runs only when a person acted (a press, a key, typing). Continuations (`THEN`, `ELSE`) count as part of that act. Changes to what is on screen (navigate, open a panel) are exempt. Local state is exempt.
3. **Confirmation.** An `ACTION` with `CONFIRM` is confirmed by a dialog the host draws, not the view.
4. **Protected pieces.** The credential field and the way back to the host's own views cannot be drawn, covered or read by a view.
5. **Elements and URLs.** The renderer allows only known elements and safe URL schemes.
6. **Expressions are inert** (§5.8).
7. **Scope pinning.** An `OP` acts on the scope on screen. A view cannot send it to another scope unless it was granted that.

The scope keeps its own checks. A view that breaks out of the host still cannot do more than `/CAN` allows.

### 5.15 Degradation and forks

- A component the host does not know draws its `FALLBACK`, or a missing marker. The rest of the view still draws.
- A `FORMAT` the reader does not know: it refuses the view and says so.
- A node copied from another view or module keeps `DERIVED_FROM <address>` in its provenance. Forks are views with their own author.

---
---


# Part B · The rest of perspective DNA — to iterate

Part B holds the parts around shapes, flows and views: roles (§6), the space policy (§7), what a perspective stores (§8), `/CAN` (§9), themes (§10), the bundle (§11), receptors (§12), the changes in AD4M and We (§13) and open questions (§14). The decisions here stand, but this part has not had the same pass for clarity and consistency as Part A. It will be iterated.

## 6 · Roles

A role is a named position in a space: `admin`, `reviewer`, `steward`, `muted`. Roles and grants are **data of the space**, not definitions: instances of two ordinary shapes that every scope ships. The policy (§7) names roles. A flow names a **role slot** of its bundle, which the space wires to one of its roles (§6.4).

### 6.1 The core shapes

The core is a bundle every scope has, with fixed anchors under `<https://ad4m.dev/sdna/core#>` (written `core:` below). It holds four shapes:

```
SHAPE ( NAME "Role", ANCHOR <core:Role>,
  PROPERTY ( NAME "slug", ANCHOR <core:Role.slug>, TYPE string, REQUIRED ),
  PROPERTY ( NAME "name", ANCHOR <core:Role.name>, TYPE string, REQUIRED ),
  PROPERTY ( NAME "hint", ANCHOR <core:Role.hint>, TYPE string ) )

SHAPE ( NAME "RoleGrant", ANCHOR <core:RoleGrant>,
  RELATION ( NAME "role",  ANCHOR <core:RoleGrant.role>,  SHAPE "Role", ONE, REQUIRED ),
  PROPERTY ( NAME "agent", ANCHOR <core:RoleGrant.agent>, TYPE address, REQUIRED ),
  PROPERTY ( NAME "revokedAt", ANCHOR <core:RoleGrant.revokedAt>, TYPE time ) )

SHAPE ( NAME "Policy", ANCHOR <core:Policy>, …  )        §7.1
SHAPE ( NAME "Wiring", ANCHOR <core:Wiring>, …  )        §11.9
```

A role is an instance of `Role`:

```
ROLE ( SLUG "reviewer", NAME "Reviewer",
       HINT "Approves finished work. Two reviewers must accept before a task is done." )
                                                       {by:did:carol, at:T0, level:signed}
```

| Field | Meaning |
|---|---|
| `SLUG` | the name the policy uses. Unique in a space, fixed once written |
| `NAME` | the name shown to people. May be edited |
| `HINT` | what holding the role means, in plain words. A group reads it before it grants the role |

`admin` is always there. The scope writes it when the space is made.

**Recognised by anchor, not by a flag or a guess.** A node is a role or a grant because its class anchor is `core:Role` or `core:RoleGrant` and its structure fits, like any instance (§3.2). There is no marker. The scope does **not** infer "a grant" from "has a DID field": an assignee, an author, an invitee and a reviewer of one task all carry DIDs, and none of them grants anything. Only the core anchors do.

### 6.2 Grants

A grant is an instance of `RoleGrant`: a statement that an agent holds a role.

```
ROLE_GRANT ( ROLE <role-reviewer>, AGENT <did:alice> )        {by:did:carol, at:T1, level:signed}
ROLE_GRANT ( ROLE <role-reviewer>, AGENT <did:alice>,
             REVOKED_AT T9 )                                    the same grant, later
```

- An agent **holds** a role from the time the grant was written until its `REVOKED_AT`. With no `REVOKED_AT`, the agent holds it now.
- A grant is revoked by writing its `REVOKED_AT`. It is **never deleted**. Who held what, and when, is what the judgement of earlier policy versions and of earlier votes reads.
- The agent who created the space holds `admin` while nobody else does. So a new space always has somebody who can change its rules.

**Why writes to them are governance.** The scope knows the core anchors. A write to an instance of `core:Role`, `core:RoleGrant`, `core:Policy` or `core:Wiring` is a **governance action** (§7.3): no wildcard reaches it, only permissions that name it exactly. Roles and grants are never deleted; a role is retired by revoking its grants. Every such write is judged by the policy in force with the roles its writer held **at the time of the write**. That is all that makes them special. Their storage, sync, query and views are those of any instance.

### 6.3 Roles in time

Time enters social DNA only through roles. Every test of a role asks: did the agent hold it **at the time of the statement** being judged?

```
held(agent, role, T)  ⇔  some ROLE_GRANT(ROLE=role, AGENT=agent){at<=T}
                          with no REVOKED_AT, or REVOKED_AT > T
```

| Statement judged | `T` is |
|---|---|
| a write, against the policy | the time of the write |
| a policy version, coming into force | the time the version was written (§7.6) |
| a vote, counting toward a consensus rule | the time of the vote (§4.4) |
| a `/CAN` answer | now |

The time of a statement is the time in its provenance. The writer chooses it. Open question 3 (§14) is about that.

### 6.4 Role slots: what a bundle declares

A bundle does not define roles. A bundle author cannot know which positions a group has, or what it calls them. A bundle declares the **slots** its flows need:

```
NEEDS_ROLE ( SLOT "reviewer",
             HINT "Approves finished work. Two must accept before a task is done." )
NEEDS_ROLE ( SLOT "lead", HINT "Can drop a task." )
```

Inside the bundle, flows and views use the slot: `OF @REVIEWER` is the slot `reviewer`. The space **wires** each slot to one of its `Role` instances (§11.9): `reviewer` → the space's `Reviewer`, or its `Maintainer`, or its `admin`. The wiring is the space's decision, made at install or later in the social DNA editor. Changing it is a governance action.

- `@MEMBER` and `@ADMIN` are not slots. They need no wiring.
- `@SLOT` in a flow reads as: an agent who held **the role the slot is wired to** at the time of the statement. The wiring in force at that time is used, so rewiring does not reach back into earlier votes.
- An **unwired** slot matches nobody. A flow that needs it cannot move; `/CAN` says why (§9.2).

---

## 7 · The space policy

The policy says who may make which write in a space. It is held in the space, as versions, and the group changes it. It is not part of a flow and not part of a bundle. Each version is an instance of the core shape `Policy` (anchor `core:Policy`, §6.1), so it is found, synced and signed like any instance, and the scope knows writes to it are governance.

This section is the policy of We's [policy spec](https://github.com/coasys/we/tree/dev/docs/spec/policy) ([format](https://github.com/coasys/we/blob/dev/docs/spec/policy/format.md), [judgement](https://github.com/coasys/we/blob/dev/docs/spec/policy/judgement.md), [ODRL reading](https://github.com/coasys/we/blob/dev/docs/spec/policy/odrl.md)), written as semantic trees. The semantics and the refusal reasons are the same. The decision behind it is We's [a space policy is an allow-list judged at the write](https://github.com/coasys/we/blob/dev/docs/architecture/decisions/2026-10-25-a-space-policy-is-an-allow-list-judged-at-the-write.md). Where the tree form adds or loses something, §7.8 says so.

### 7.1 The policy tree

```
POLICY ( FORMAT 1, ?FROZEN )                                   {by:did:carol, at:T5}
  PERMISSION ( ACTION "*.create",    BY ( MEMBER ),        EXCEPT ( ROLE "muted" ) )
  PERMISSION ( ACTION "*.delete",    BY ( AUTHOR, ROLE "moderator" ) )
  PERMISSION ( ACTION "Task.edit",   BY ( MEMBER ),        WHEN ( CHANGE ( ONLY ( "due" ) ) ) )
  PERMISSION ( ACTION "Delivery.*",  BY ( MEMBER ) )
  PERMISSION ( ACTION "Policy.edit", BY ( ROLE "admin" ) )
  PERMISSION ( ACTION "RoleGrant.create", BY ( ROLE "admin" ) )
  PERMISSION ( ACTION "RoleGrant.edit",   BY ( ROLE "admin" ) )
  PERMISSION ( ACTION "Wiring.edit",      BY ( ROLE "admin" ) )
```

`ROLE "slug"` names a `Role` instance of the space by its slug. A policy never names a bundle's slot: slots reach the policy only through the wiring.

| Child | Meaning |
|---|---|
| `FORMAT` | REQUIRED. `1` in this version |
| `FROZEN` | nobody may change this policy again |
| `PERMISSION` | an action some actors may take, maybe under a condition |
| `ACTION` | REQUIRED. An action or a wildcard (§7.2) |
| `BY` | REQUIRED. A non-empty list of actors (§7.3) |
| `EXCEPT` | actors it does not reach, even where `BY` does. A mute is `EXCEPT ( ROLE "muted" )` |
| `WHEN` | a condition the write must meet (§7.3) |

**Allow only.** Every permission allows. There are no deny rules and no order between permissions. Any one permission that allows a write is enough. A mute or a ban is an `EXCEPT` on the permissions it narrows.

**An ODRL profile.** A `POLICY` is an ODRL 2.2 `odrl:Set` with `odrl:profile pol:`. A `PERMISSION` is an `odrl:permission`: `ACTION` gives `odrl:action` and `odrl:target`, `BY` is `odrl:assignee`, `EXCEPT` is a refinement `pol:actor odrl:isNoneOf`, `WHEN` is a refinement or a constraint. The profile has no prohibitions, duties or obligations. We's [ODRL reading](https://github.com/coasys/we/blob/dev/docs/spec/policy/odrl.md) gives the full mapping. Each tree symbol has the IRI of its ODRL term, so a tree reads as the same RDF (§11.3).

### 7.2 Actions

An action is a kind of write to instances of one shape. Nobody invents action names. They come from the social DNA:

| Source | Actions |
|---|---|
| a shape `T` | `T.create`, `T.edit`, `T.delete`, `T.r.add`, `T.r.remove` (relation `r`) |
| a flow or operation `F` | `F.start` (create a run), `F.t.propose`, `F.t.vote` (transition `t`), `F.complete` (mint the receipt). Running an operation is `F.start` and `F.complete` together. The completion writes are judged as well, each under its own action |
| governance (writes to the core shapes) | `Policy.edit`, `Role.create`, `Role.edit`, `RoleGrant.create`, `RoleGrant.edit`, `Wiring.edit`. There is no `Role.delete` or `RoleGrant.delete`: they are never deleted (§6.2) |
| the scope | `Bundle.install`, `Bundle.uninstall` |

Every write to a `POLICY` (create, edit or delete) is the one action `Policy.edit`.

**Wildcards.** `*` covers every action. `*.create`, `*.edit`, `*.delete` cover that write to every shape. `*.*.add`, `*.*.remove` cover every relation. `F.*` covers every action of flow `F`.

**Scope, not precedence.** An action named exactly is governed only by the permissions that name it. Once a policy names `Task.edit`, no wildcard says anything about editing a task. Every permission still only allows.

### 7.3 Actors, conditions and governance actions

| Actor | Reaches |
|---|---|
| `ANYONE` | whoever writes, member or not |
| `MEMBER` | a member of the space |
| `AUTHOR` | the author of the instance written to. For a create, the agent creating it |
| `ROLE "slug"` | an agent who holds the role at the time of the write (§6.3) |

`WHEN` narrows a permission:

| Condition | Holds when |
|---|---|
| `RECORD ( FIELD value, … )` | the instance holds each value **before** an edit or delete and **after** a create or edit. So an edit cannot move an instance out of what the permission covers |
| `CHANGE ( ONLY ( fields ) )` | an edit changes no field outside the list |
| `CHANGE ( NOT ( fields ) )` | an edit changes none of the fields |

Values are compared by equality only: text, number or boolean, the same scalar written either way. A field with no value meets no condition. `CHANGE` is only for an edit.

**Governance actions.** The actions on instances of the core shapes (`Policy`, `Role`, `RoleGrant`, `Wiring`, §6.1) are governance actions. The scope recognises them by the core anchors, not by a name a bundle could reuse: a bundle shape named `Role` with its own anchor is an ordinary shape. **No wildcard reaches them.** Who may change the policy, define roles or grant them is said only by permissions that name those actions exactly. So a rule that opens everything to members cannot hand them the rules. `Bundle.install` and `Bundle.uninstall` are governance actions too (an addition of this draft).

A policy with `FROZEN` refuses `Policy.edit` to everybody. A policy that is not frozen MUST let some actor take `Policy.edit`, or it is not valid.

### 7.4 The judgement

A write is judged as a **request** (`ACTION`, the instance's `AUTHOR`, `BEFORE`, `AFTER`, `CHANGED` fields) with **facts** about the writer (the agent, whether a member, the roles held at the time of the write). An agent acting for another is judged as that other agent, narrowed by its grant (spec.md §8.16).

`judge(policy, request, facts)` answers **allowed** or a **refusal**. In order:

1. A policy whose `FORMAT` is newer than the reader knows refuses every write: `newer-format`.
2. `Policy.edit` under a frozen policy is refused: `frozen`.
3. The permissions **governing** the action are those that name it exactly. Where none does, the wildcards that cover it. Never wildcards for a governance action.
4. A governing permission **reaches** the writer when some actor in `BY` matches and no actor in `EXCEPT` does.
5. A permission that reaches the writer **allows** the write when its `WHEN` holds. A `RECORD` condition is checked against `BEFORE` and `AFTER`, each where the request has it.
6. If any governing permission allows the write, it is **allowed**.
7. Otherwise, if a governing permission reached the writer and only its condition failed: `condition`, with the permission that failed. The writer may do this sometimes, which is worth telling apart from never.
8. Otherwise: `not-permitted`.

The judgement is a pure function. The same policy, request and facts give the same answer in every implementation. We's [conformance vectors](https://github.com/coasys/we/blob/dev/docs/spec/policy/conformance.md) hold every scope to it.

### 7.5 Refusals

```
REFUSAL ( KIND not-permitted, ACTION "Task.delete" )
REFUSAL ( KIND condition,     ACTION "Task.edit", PERMISSION <address> )
```

| `KIND` | The write is refused because |
|---|---|
| `not-permitted` | no permission allows it for this writer |
| `condition` | a permission reaches the writer, and its condition does not hold |
| `frozen` | the policy is frozen, and the write would change it |
| `newer-format` | the policy is in a format this reader does not know |
| `unreadable` | the policy versions, roles, grants or wirings could not be read. A failed read MUST NOT count as "no policy" |
| `needs-agreement` | the write would set by hand what a flow with consensus decides. Propose the move instead (§4.5) |

A refusal is data. A host writes its own words for it.

### 7.6 The policy in force

A space holds its policy as versions: `POLICY` statements, each a whole policy. Changing the rules writes a new version. Nobody edits a version in place. The **policy in force** is worked out from the versions:

1. Start from the **open policy**: members may take every action, and only `admin` may take the governance actions. A space with no versions is governed by it.
2. Take the versions oldest first, by the time in their provenance, then by address.
3. Read each leniently. A permission that is not well formed is dropped. A version that is not a policy is skipped.
4. A version comes into force only if **the policy in force when it was written** allowed its author `Policy.edit`, judged with the roles its author **held when it was written** (§6.3). A version is never judged by itself, so none can approve itself. A role granted later does not bring back a version written before.
5. The policy in force is the last version that came into force, or the open policy.

A version an admin wrote stays in force after the admin steps down. The group accepted it then.

```
ASK ( PATTERN /POLICY_IN_FORCE(<p: POLICY>), LIVE )      a derived tree, like /CAN
```

### 7.7 Changing the policy

`Policy.edit` is an ordinary permission. Whoever it reaches writes a new version. There is no second amendment mechanism.

A group that wants to decide first runs a flow (for example "Decision", §4.8) on a draft of the new policy. When it is adopted, an agent whom `Policy.edit` reaches writes the version. The flow's completion writes may not write it (§4.6). The flow receipt of the decision is the record that the group agreed. Whether a flow may hold `Policy.edit` itself is open question 4 (§14).

### 7.8 What the tree form adds and loses

| | We's JSON | This tree form |
|---|---|---|
| semantics, refusal reasons, the policy in force | as specified | the same |
| author and time of a version | `createdAt` and the record's creator | the node's provenance. The time is still the writer's choice, so the backdating problem is the same |
| which permission failed | an index into the list | the permission's address. Stays valid when versions are compared |
| signatures | from the backend, if any | each version is signed by its author. A peer can check who wrote it, not only when |
| flow actions `F.start`, `F.t.propose`, `F.t.vote`, `F.complete` | not in We's profile | added. They follow the same scope rule |
| `Bundle.install` | not in We's profile | added, as a governance action |
| conditions | equality only | equality only. A Semtrex pattern in `WHEN` would be richer but would change the semantics. Left as We's open question |
| lenient reading | defined on JSON | the same, on trees |
| interchange | JSON | a 1:1 mapping to the JSON. Nothing is lost either way |

---

## 8 · What a perspective stores, by kind

| Part | Written by | Changes | Example |
|---|---|---|---|
| shapes, flows, views, role slots | always inside a bundle: an installed one, or the space's local bundle when a member writes one by hand | with a new bundle version, or by edits to the local bundle the policy allows | `BUNDLE/SHAPE "Task"` |
| policy versions | whoever `Policy.edit` reaches | new version per change, never edited | `POLICY ( … )`, a `core:Policy` |
| roles | whoever `Role.create` reaches | name and hint edited; never deleted | `ROLE ( … )`, a `core:Role` |
| role grants | whoever `RoleGrant.create` reaches | `REVOKED_AT` written, never deleted | `ROLE_GRANT ( … )`, a `core:RoleGrant` |
| wirings | whoever `Wiring.edit` reaches | rewired; each version kept, like the policy | `WIRING ( … )`, a `core:Wiring` |
| runs, proposals, votes, flow receipts and completion writes | members; a receipt and its writes by whoever minted it | grow; a run is reduced, never stored as state; a counted receipt is a ratchet | `RUN`, `VOTE`, `FLOW_RECEIPT` |
| themes | a member (space theme) or the agent (own choice) | any time | `THEME ( … )` |
| instances | members | any time the policy allows | a `Task` |

---

## 9 · Capability discovery: what can I do here?

A view needs to know which actions to offer. It must not compute this itself, and it must not rely on one host. So it asks the scope.

### 9.1 The question

`/CAN` is a derived tree. The scope computes it for the agent who asks, for one node, now:

```
ASK ( PATTERN /CAN(AT=<node>, *<a: ACTION>, *<c: CLOSED>),
      ?ENVELOPE ( LIMIT n, OFFSET n ),
      ?LIVE )
```

- `AT` is any node: an instance, a run, a collection (`<channel-7>`: may I post here?), or the scope (may I create a Task? may I change the policy?).
- The answer is for the caller. There is no `AS`. A bot gets its own answer, narrowed by its grant.
- With `LIVE`, the scope sends a new answer when a vote, a role grant, a wiring, the policy in force or the instance changes.
- `DESCRIBE ( AT <node> )` gives the node's shape, its runs and its `/CAN` in one answer.

### 9.2 The answer

```
CAN
  AT    <node>
  STATE "review"                                    if a run is on the node
  ACTION
    NAME   "Delivery.approve.vote"
    KIND   vote                                     create | edit | delete | add | remove
                                                    | start | propose | vote | complete
                                                    (an operation: start)
    LABEL  "approve"
    FLOW   "Delivery", TRANSITION "approve", TO "done"
    OP     EMIT ( VOTE ( PROPOSAL <p-2>, VALUE ?value ) )     a tree with holes
    PARAMS ( PARAM ( NAME "value", ONE_OF ( accept, reject, abstain ) ) )
    COUNTS ( YES, ACCEPT 1, NEED 2 )                 whether my vote counts, and the tally
    WRITES ( UPDATE ( INSTANCE <task-1>, SET ( DONE_AT ) ) )   the completion writes ahead
    CONFIRM                                          the host asks before sending
    BECAUSE ( PERMISSION <address>, TRANSITION <address> )
  CLOSED
    NAME   "Task.delete"
    REASON ( KIND not-permitted )
```

`REASON/KIND` is a refusal kind of the policy (§7.5) or of the flow (§4.5): `not-permitted`, `condition`, `frozen`, `unreadable`, `needs-agreement`, `wrong-state`, `requires` (with `MISSING <pattern>`), `unwired` (with `SLOT "reviewer"`: the flow needs a role slot the space has not wired, §6.4), `level`, `grant`. An action `KIND complete` (`OP EMIT ( COMPLETE ( RUN <run> ) )`, with the completion `WRITES` it will sign) appears once the run is ready to complete (§4.6), for every caller the policy allows `F.complete` and each completion write. An operation with no consensus appears as `KIND start`: running it completes it. While the scope cannot read the rules yet, it answers `PENDING` instead of `ACTION` or `CLOSED`. `PENDING` is not a refusal: the answer may change by itself.

### 9.3 How the scope computes it

1. **Candidates.** From the shape of the node (`create`, `edit`, …), the runs on it (open transitions, open proposals, `complete` once ready), and the flows and operations whose `FOR` it matches (`start`).
2. **Policy.** For each candidate: the judgement of §7.4 under the policy in force, with the caller's roles now. `WHEN` is folded into the `OP`: fields it forbids are left out of the holes.
3. **Flow.** For flow candidates: the current state, `BY`, `GUARD`, `REQUIRES` of the target. For `complete`, and for an operation with no consensus, each completion write is judged for the caller too (§4.6).
4. **Agent.** The grant of an agent acting for another, and level.

The open ones become `ACTION`, the rest `CLOSED`.

### 9.4 Rules

1. The scope MUST compute `/CAN` with the same judgement it uses for writes. They cannot disagree.
2. An `ACTION`'s `OP`, with its holes filled, MUST be accepted if nothing changed in between. `/CAN` is advice; the write is the check.
3. `CLOSED` is optional. A view that does not ask for it does not get it.
4. `/CAN` is never stored and never synced.
5. A host MAY hide actions. It MUST NOT add actions that `/CAN` did not give.

### 9.5 Worked example

Run `<run-1>` of "Delivery" on `<task-1>` is in "review". Carol proposed "approve" (`p-2`). The policy is §7.1. Alice holds `reviewer`. Dan is a member. Erin is a member and holds `muted`.

Alice asks:

```
ASK ( PATTERN /CAN(AT=<task-1>, *<a: ACTION>, *<c: CLOSED>) )
→ CAN ( AT <task-1>, STATE "review",
    ACTION ( NAME "Delivery.approve.vote", KIND vote, LABEL "approve",
             OP EMIT ( VOTE ( PROPOSAL <p-2>, VALUE ?value ) ),
             COUNTS ( YES, ACCEPT 1, NEED 2 ) ),
    ACTION ( NAME "Task.edit", KIND edit,
             OP EMIT ( UPDATE ( INSTANCE <task-1>, SET ( DUE ?due ) ) ) ),
    ACTION ( NAME "Comment.create", KIND create,
             OP EMIT ( CREATE ( SHAPE "Comment", TEXT ?text, ON <task-1> ) ) ),
    CLOSED ( NAME "Task.delete", REASON ( KIND not-permitted ) ) )
```

`SET` has only a `DUE` hole: `CHANGE ( ONLY ( "due" ) )` forbids the rest. There is no status to edit: the task's state is its run's (§2.3).

Dan asks. Dan may vote, because `Delivery.*` reaches members. But his vote does not count toward `AT_LEAST 2, OF @REVIEWER`. So the action is open with `COUNTS ( NO, REASON ( KIND requires, MISSING @REVIEWER ) )`. A view can show "your vote is advisory" or hide the button.

Erin asks: `Comment.create` is `CLOSED ( REASON ( KIND not-permitted ) )`. The `EXCEPT ( ROLE "muted" )` takes her out of the only permission that covers it.

Bob, a reviewer, votes accept. The rule is met; the run is ready to complete. Every `LIVE` `/CAN` on `<task-1>` gets a new answer: the vote action is gone, and `ACTION ( NAME "Delivery.complete", KIND complete, OP EMIT ( COMPLETE ( RUN <run-1> ) ), WRITES ( UPDATE ( INSTANCE <task-1>, SET ( DONE_AT ) ), … ) )` is there for Alice, Bob and Dan alike. Whoever sends it first mints the receipt and signs `DONE_AT`.

---

## 10 · Themes

A theme says how views look: colours, type, spacing, motion, brand.

```
THEME ( NAME "Coasys dark", FAMILY dark,
        TOKEN ( COLOR_ACCENT "#5b7fd6" ), BRAND ( LOGO <address> ) )
```

- A theme is chosen **per space** (a member sets the space's theme, if the policy allows `Theme.edit`) or **per agent** (an agent's own choice, held in the agent's home scope). The agent's choice wins on the agent's screen.
- A view never sets a theme. It may name one it was designed for (`THEME_REF`, §5.13).
- A theme is published to a language on its own and fetched by address. It is not part of a bundle (§11.1).
- The token vocabulary is the core catalog's. A theme sets values for names; it adds no names.

---

## 11 · The bundle

A bundle carries social DNA from one space to another. It carries **definitions**: what things are, how they move, which positions they need (as slots), and how they are shown. It does not carry what a group decided or did in its space.

### 11.1 In the bundle, and not

| Part | In a bundle | Why |
|---|---|---|
| shapes | yes | they say what the data is. Two spaces with the same shape read the same data |
| flows and operations, with their `ON_COMPLETE WRITES` | yes | they are how the data moves. The writes belong to the completion that makes them |
| views | yes | they are how the data is shown and used |
| role slots (`NEEDS_ROLE`: slot, hint) | yes, the ones its flows and views use | a flow says `OF @REVIEWER`. The space must know what the bundle means by it, to wire it to a role |
| roles | no | a role is the group's position, an instance of `core:Role` in the space. Two bundles' `reviewer` slots may go to one role or two |
| wirings | no | which role fills a slot, and which shapes and flows fill a bundle's needs, is the space's decision (§11.9) |
| the space policy | no | it is the group's, per space, in versions, judged by who wrote it when. A bundle author cannot sign for a group. A bundle that changed it at install would bypass `Policy.edit` |
| role grants | no | who holds a role is a decision of each space |
| runs, proposals, votes, flow receipts | no | they are the live data of one space |
| themes | no | a theme is chosen per space or per agent. Many bundles share one theme. A view may name one (`THEME_REF`) |
| instances | no, except `SEED` | the data of a space. `SEED` is starter content, written by whoever creates the space |

So the line between bundle and space is the line between definition and the rest. Everything Part A defines (shapes, role slots, flows, views) lives in a bundle inside the perspective; a space's hand-made definitions live in its local bundle (§0). Roles, grants, policy, wirings, runs, themes and instances sit next to the bundles, never in one.

### 11.2 The tree

```
BUNDLE {PROVENANCE ( AUTHOR <did>, TIME …, COVERS tree, COVERED <cid>, PROOF ( … ) )}
  HEADER ( NAME "Tasks", VERSION "1.2.0", NAMESPACE <https://coasys.org/sdna/task#>,
           ?SUPERSEDES <address>, ?DESCRIPTION, ?ICON, ?LICENSE )
  SYMBOLS ( *SYMBOL ( NAME, IRI ) )
  *SHAPE  *NEEDS_ROLE  *FLOW  *VIEW
  *SEED ( ON create-space, <EMIT trees> )
  ?NEEDS
```

| Part | Pattern |
|---|---|
| bundle | `/BUNDLE(HEADER, SYMBOLS, *SHAPE, *NEEDS_ROLE, *FLOW, *VIEW, *SEED, ?NEEDS)` |
| every view, and every fragment | `/BUNDLE/VIEW(<n: NAME>)`, `/BUNDLE/FRAGMENT(<n: NAME>)` |
| every role slot a flow names | `/BUNDLE/FLOW/%<r: @*>` |
| every anchor a shape declares | `/BUNDLE/SHAPE/%<a: ANCHOR>` |
| every component a view uses | `/BUNDLE/VIEW/%<c: COMPONENT_REF>` |

A bundle validator refuses a bundle that:

- has a `POLICY`, `ROLE`, `ROLE_GRANT`, `WIRING`, `RUN` or `THEME` child;
- has a flow or view that names a slot the bundle does not declare with `NEEDS_ROLE` (except `@MEMBER` and `@ADMIN`), or two `NEEDS_ROLE` with one `SLOT`;
- has a `TRANSITION` with writes, or completion `WRITES` to an instance of a core shape (§6.1);
- has a shape whose root anchor, or a property's or relation's anchor, is under the core namespace `core:`. A bundle cannot make its data a governance record;
- gives two symbols of one shape the same anchor.

### 11.3 Symbols and names

- Each symbol has an anchor, an IRI (spec.md §3.7). The bundle reads as RDF: the base node is the subject, the symbol the predicate, the subtree the object.
- `NAMESPACE` is the bundle's namespace `N` for default anchors (§3.1). It SHOULD be an IRI its author controls. Without it, `N` is `<bundle language>:<cid of the first version>#`, so the derived anchors stay the same across versions that name it in `SUPERSEDES`.
- Names inside the bundle (`"Task"`, `"Delivery"`, `"reviewer"`) are local aliases. `<bundle address>#Task` names the definition from outside; the anchor of the shape names the class.
- **Meaning goes by anchor, not by name.** Two bundles that both name a shape `Task` share nothing unless their anchors match. Two that give different names to one anchor read the same data.
- **Role slots are local.** `SLOT "reviewer"` means nothing outside its bundle until the space wires it (§11.9). Two bundles' `reviewer` slots do not collide.

### 11.4 Needs: languages, components, profiles, bundles

```
NEEDS
  LANGUAGE  ( ADDRESS <cid>, FOR "Task.pr", ROLE resolver )
  COMPONENT ( NAME "Columns", ADDRESS <component language>:<cid>, ?FALLBACK "Column" )
  PROFILE   ( NAME "navigation", VERSION "1" )
  FUNCTION  ( NAME "calendarMonth", CATALOG <address> )
  CAPABILITY ( GROUP "content.write" )           what the views ask to be granted
  BUNDLE    ( ADDRESS <cid>, VERSION "^1" )       another bundle it builds on
```

- A runtime or host checks `NEEDS` against a walk of the bundle. The walk wins: a list the author writes is a claim.
- A `BUNDLE` need names what this bundle uses of the other (a shape, a flow) by its name there. Which installed bundle fills it is wired by the space (§11.9). Where the anchors already match, the wiring is found without a person.
- A missing `LANGUAGE` or `BUNDLE` refuses the install: `REFUSAL ( KIND not-supported, WHAT "NEEDS/LANGUAGE" )`.
- A missing `COMPONENT` with a `FALLBACK` installs; the install screen says so.
- `CAPABILITY` groups are shown to the person in plain words at install. The person grants them.

### 11.5 Address and version

- A bundle is an expression in a **bundle language**. Its address is `<bundle language>:<cid of the canonical encoding of the tree>`. One address is exactly one version.
- Publish: `RESOLVE ( PUT ( LANGUAGE <bundle language>, VALUE <BUNDLE> ) )`. Fetch: `RESOLVE ( GET <address> )`.
- **Text file.** A bundle travels as a UTF-8 file in the tree notation, ending in `.sdna`. JSON is an import and export form. The CID is over the canonical encoding, not the text.
- **Version** is semver over meaning. Patch: views, hints. Minor: added parts (an optional property, a state, a transition, a role slot, a view). Major: removed or stricter parts (a required property, a removed state, a stricter consensus rule, a changed anchor).
- **`SUPERSEDES`** points to the previous version. Two versions that supersede the same one are a fork. A scope shows both.
- Instances carry no bundle version. Data written under 1.1 is found by 1.2 if its structure fits.

### 11.6 Signature and levels

The root's provenance covers the whole tree (`COVERS tree`). One signature proves every part.

| Level | When | The scope |
|---|---|---|
| `verified` | the signature checks and the author resolves through the agent language | installs it if the policy allows `Bundle.install` |
| `signed` | the signature checks | the same, and the install screen says the author is not verified |
| `hosted` | it came from a store that is not agent-centric, with `VIA <store>` | the same, and the install screen says "from `<store>`, not signed by its author" |
| `unsigned` | none | refused by default |

Parts added later (a view a group adds) are statements of their own authors.

### 11.7 Install and upgrade

```
EMIT ( INSTALL ( BUNDLE <address>, ?DISPLAY ours|theirs, ?WIRE ( *SLOT ( NAME, ROLE <role> ) ) ) )
→ RECEIPT ( ID <installation>, UNWIRED ( *SLOT ), ROLES_UNHELD ( *SLUG ) )
| REFUSAL ( KIND not-permitted, ACTION "Bundle.install" )
| REFUSAL ( KIND not-supported, WHAT "NEEDS/LANGUAGE" )
| REFUSAL ( KIND invalid,       WHAT "BUNDLE/FLOW/ON_COMPLETE/WRITES" )

EMIT ( INSTALL ( BUNDLE <new>, REPLACES <old> ) )          upgrade
EMIT ( UNINSTALL ( BUNDLE <address> ) )

DESCRIBE → DESCRIPTION ( SOCIAL_DNA ( *INSTALLED ( BUNDLE, VERSION, BY, AT ) ), CAPABILITY "CAN", … )
```

- Install writes the shapes, role slots, flows and views into the scope's social DNA, each with the bundle as its source.
- Install writes **no** policy version, **no** role and **no** grant. With `WIRE`, it also writes a `Wiring` (§11.9), and is then judged as `Wiring.edit` as well. A new space is governed by the open policy (§7.6) until the group writes one. A space that has a policy keeps it.
- `UNWIRED` lists the slots no role fills yet. `ROLES_UNHELD` lists wired roles that nobody holds. A flow that needs `@REVIEWER` cannot move until the slot is wired and somebody holds that role. A host shows both after install, with the way to wire slots (the social DNA editor) and grant roles. A host MAY offer to wire a slot to a role with the same slug, or to create that role; it is still the group's write.
- An action of a new shape or flow is covered by the wildcards of the policy in force, until the group names it. So a new bundle is as open as the policy already is, and no more.
- On upgrade, the person is asked only about what is new: new needs, new capability groups, new slots. Existing wirings stay.
- Uninstall removes the social DNA. It does not remove instances, runs, roles, grants, wirings or policy versions.

**Suggested policy.** A bundle author who wants to say how the bundle is meant to be governed writes it in the `HINT` of the slots and flows. A suggested policy tree that the group can adopt is open question 5 (§14).

### 11.8 Views as statements, and editing them

An installed view is a statement in the scope, like any instance. A group can edit it:

```
EMIT ( UPDATE ( INSTANCE <view>, SET ( BODY … ), IF_VERSION <v> ) )
```

`IF_VERSION` makes the write fail with `REFUSAL ( KIND already-exists, WHAT "UPDATE/IF_VERSION" )` if somebody else saved first. Editing a view is the action `View.edit`, judged like any other.

### 11.9 Wiring bundles

A bundle names what it needs by its own local names: role slots (§6.4), and the shapes and flows of other bundles (`NEEDS/BUNDLE`, §11.4). The space says what fills each of them. That is the **wiring**, an instance of the core shape `Wiring` (anchor `core:Wiring`), one per installed bundle:

```
WIRING                                                    {by:did:carol, at:T2, level:signed}
  BUNDLE <tasks 1.2.0>
  SLOT  ( NAME "reviewer", ROLE <role-maintainer> )        a Role instance of the space
  SLOT  ( NAME "lead",     ROLE <role-admin> )
  NEED  ( NAME "Comment",  SHAPE <comments 2.0>#Comment )  another bundle's shape
  NEED  ( NAME "Review",   FLOW  <reviews 1.0>#Review )    another bundle's flow
```

- The wiring lives in the space, outside every bundle. A bundle never ships one.
- It is made at install (`WIRE`, §11.7) or later in the **social DNA editor**, the host's screen for it. Making or changing it is the governance action `Wiring.edit` (§7.3).
- It is kept in versions like the policy. A test of `@SLOT` at time `T` uses the wiring in force at `T` (§6.4), so rewiring does not change who counted for an earlier vote.
- A slot may be wired to any `Role`, including `admin`. Several slots, from one bundle or many, may be wired to one role.
- A `NEED` is filled by a shape or flow of an installed bundle. The editor proposes matches by anchor (§3.1): a shape whose root anchor is the one the need expects fills it without a choice. A need with no match is listed, like an unwired slot.
- An unwired slot matches nobody; an unfilled need makes the parts that use it fail with `unwired` (§9.2). Nothing is guessed.

---

---

## 12 · By receptor

| Receptor | Shapes | Roles | Flows | Policy | Views | Bundle |
|---|---|---|---|---|---|---|
| **AGENT** | — | holds grants; gives grants to bots | signs proposals and votes; mints receipts and signs their writes | writes versions, if `Policy.edit` reaches it | is `$self`; grants capabilities at install | signs as author; installs |
| **PERSPECTIVE** (scope) | checks writes; answers ASK | stores grants; answers `held` as of a time | reduces runs; checks receipts and picks the counted one | works out the policy in force; judges every write; computes `/CAN` | stores views as statements | installs; answers DESCRIBE |
| **LANGUAGE** | resolves `RESOLVE_VIA` values | — | — | — | holds components and themes | holds bundles |
| **HOST** (not a receptor) | — | shows who holds what | — | shows refusals in its own words | draws views; passes signals; enforces §5.14 | shows the install screen |

**One round trip.** A person opens the task board.

1. The host loads the `VIEW` from the scope and checks `NEEDS` against what it has.
2. For `EACH /TASK …`, it sends `ASK ( PATTERN …, LIVE )`. The scope answers with matches.
3. For each card, it sends `ASK /CAN(AT=<task>, …), LIVE`. The scope runs flows and the policy in force, and answers with `ACTION`s.
4. The person presses "approve". The host checks the gesture and sends the `OP`.
5. The scope judges the write, stores the signed vote, reduces the run. It is ready to complete. `/CAN` now offers "complete" to everybody allowed; the person (or any other member, later) completes it, and the receipt and its `ON_COMPLETE` writes land in one batch signed by whoever completed it.
6. Both LIVE asks get new answers. The card moves to the "done" column and the button goes away.

---

## 13 · Changes this needs in AD4M and We

Each item names what is there today (AD4M `dev` at `c1a4cbacd`, We `origin/dev`) and what has to change to match this draft.

### 13.1 AD4M

1. **No space policy in the executor.** `rust-executor/src/perspectives/` has no policy, no permission and no write judgement. Every link a member can sign is accepted. *Change:* add the policy of §7 to the perspective: the core shapes `Role`, `RoleGrant`, `Policy`, `Wiring` (§6.1) as SHACL classes with fixed `core:` anchors, recognised by `target_class`; `policy_in_force` as of a time; `judge` on every write path (`add_links`, `link_mutations`, class instance writes). Run We's policy conformance vectors against it. A failed read refuses with `unreadable`.
2. **`flow_actions` does not check who may act.** [`rust-executor/src/mcp/tools/flows.rs:448`](https://github.com/coasys/ad4m/blob/f824a06165cc1e27e668df924362f15e6e982083/rust-executor/src/mcp/tools/flows.rs#L448) returns `available_transitions(&flow, &instance.current_state)`: every transition out of the current state, for every caller. It checks no role, no guard and no policy. *Change:* replace it with `/CAN` (§9): the policy judgement, `BY`, `GUARD`, `REQUIRES`, and `COUNTS` for votes, per caller, with reasons.
3. **Consensus is a threshold only.** `ConsensusRule { n, fromRole }` in [`rust-executor/src/perspectives/shacl_parser.rs:340`](https://github.com/coasys/ad4m/blob/f824a06165cc1e27e668df924362f15e6e982083/rust-executor/src/perspectives/shacl_parser.rs#L340) counts distinct accepting DIDs. *Change:* add `RATIO`, `MAJORITY`, `EVERY`, `NO_VETO`, `ALL_OF`, `ANY_OF` (§4.4). Count rejects as well as accepts.
4. **Roles in time: already close.** [`rust-executor/src/perspectives/flow_instance/roles/mod.rs`](https://github.com/coasys/ad4m/blob/f824a06165cc1e27e668df924362f15e6e982083/rust-executor/src/perspectives/flow_instance/roles/mod.rs) and [`roles/window.rs`](https://github.com/coasys/ad4m/blob/f824a06165cc1e27e668df924362f15e6e982083/rust-executor/src/perspectives/flow_instance/roles/window.rs) judge a vote's `fromRole` as of the vote's own timestamp, and revoke by a signed tombstone, never by deletion. This is §6.3. *Change:* use one grant record for flows and the policy: the core `RoleGrant` shape (§6.2). Today AD4M's role is any class a `ModelQuery` matches, revoked by a `ROLE_GRANT_REVOKED_PREDICATE` link ([`perspectives/monotonic.rs:108`](https://github.com/coasys/ad4m/blob/f824a06165cc1e27e668df924362f15e6e982083/rust-executor/src/perspectives/monotonic.rs#L108)). So a flow's `fromRole` may name any class, and the scope cannot tell a grant from any other record that holds a DID. Replace that with the core `RoleGrant` anchor; read `fromRole` as a role slot of the flow's bundle, resolved through the space's `Wiring` (§11.9). Old flows whose `fromRole` names a class can be read as a slot wired to it, until migrated.
5. **Flow receipts exist and fit; completion writes do not.** `rust-executor/src/perspectives/flow_instance/receipt/` already has the anchor of §4.6. `FlowReceipt::mint` ([`receipt/mint.rs:45`](https://github.com/coasys/ad4m/blob/f824a06165cc1e27e668df924362f15e6e982083/rust-executor/src/perspectives/flow_instance/receipt/mint.rs#L45)) derives the terminal state by refolding the carried read-set and refuses any other state. The URI is derived from the content. "Anyone may mint", and duplicate mints are benign ([`receipt/mod.rs`](https://github.com/coasys/ad4m/blob/f824a06165cc1e27e668df924362f15e6e982083/rust-executor/src/perspectives/flow_instance/receipt/mod.rs), "Anyone may mint"). Completion is a ratchet. `verify_receipt` re-checks signatures, the DNA hash and the fold, and `flow_valid_outputs` ([`produced.rs`](https://github.com/coasys/ad4m/blob/f824a06165cc1e27e668df924362f15e6e982083/rust-executor/src/perspectives/flow_instance/produced.rs)) fails closed. What differs: AD4M's receipt does not write. Its `outputs` are instances that exist before completion, bound by an `outputs_hash` the final edge's voters sign. Identical twins collapse by URI, and differing twins "sit side by side". `FlowTransition.actions: Vec<AD4MAction>` ([`shacl_parser.rs:466`](https://github.com/coasys/ad4m/blob/f824a06165cc1e27e668df924362f15e6e982083/rust-executor/src/perspectives/shacl_parser.rs#L466)) is stored as `ad4m://transitionActions` ([`:808`](https://github.com/coasys/ad4m/blob/f824a06165cc1e27e668df924362f15e6e982083/rust-executor/src/perspectives/shacl_parser.rs#L808), [`:1517`](https://github.com/coasys/ad4m/blob/f824a06165cc1e27e668df924362f15e6e982083/rust-executor/src/perspectives/shacl_parser.rs#L1517); [`core/src/shacl/SHACLFlow.ts:846`](https://github.com/coasys/ad4m/blob/f824a06165cc1e27e668df924362f15e6e982083/core/src/shacl/SHACLFlow.ts#L846)), but no code path on `dev` runs it. Every flow-instance test uses `"actions": []`. *Change:*
   - Move the actions from transitions to `ON_COMPLETE` on the flow.
   - Let `mint` write them in the same batch as the receipt, signed by the minter, each with a `DERIVED_FROM` link to the receipt, and judged by the policy for the minter.
   - Extend `verify_receipt` to check that the batch is exactly the completion writes.
   - Count one receipt per run: the lowest content address.
   - Keep `outputs`/`outputs_hash` for flows whose outputs exist before completion (role grants via `producedByFlow`).
   - Read old `transitionActions` on a final edge as `ON_COMPLETE`, and refuse them on other edges.
6. **Operations are one-step flows.** Shapes carry `constructor_actions` and `destructor_actions` ([`shacl_parser.rs:43,47`](https://github.com/coasys/ad4m/blob/f824a06165cc1e27e668df924362f15e6e982083/rust-executor/src/perspectives/shacl_parser.rs#L43)). Other multi-write actions have no declared form. *Change:* add `OPERATION` as short for a one-step flow (§4.7). With no consensus, run and mint happen in one call. Keep constructors as the `create` of a shape. `flow_actions` (item 2) becomes `/CAN`, with `complete` once a run is ready.
7. **Anchors: already there for properties, a default rule is missing.** A SHACL shape has `target_class` ([`shacl_parser.rs:33`](https://github.com/coasys/ad4m/blob/f824a06165cc1e27e668df924362f15e6e982083/rust-executor/src/perspectives/shacl_parser.rs#L33)) and each property a `path` ([`:94`](https://github.com/coasys/ad4m/blob/f824a06165cc1e27e668df924362f15e6e982083/rust-executor/src/perspectives/shacl_parser.rs#L94)): the root anchor and the predicate anchor of §3.1. Relations have a `path` too. The shape URI defaults to `{namespace}{ClassName}Shape` ([`:28`](https://github.com/coasys/ad4m/blob/f824a06165cc1e27e668df924362f15e6e982083/rust-executor/src/perspectives/shacl_parser.rs#L28)). *Change:* none to the model. Write `ANCHOR` as `target_class` and `path`; derive a missing `path` by §3.1 (`N` + shape + `.` + name) instead of each SDK's own rule; let the type index find instances by `target_class` and required `path`s, and drop any extra marker link where one is used to find instances.
8. **No bundle.** There is no bundle tree, no bundle language and no `INSTALL` in the executor. SDNA is added per class (`add_flow`, `add_model`). *Change:* add `INSTALL`/`UNINSTALL` of a bundle (§11.7), judged as `Bundle.install`, with the validator of §11.2.

### 13.2 We

1. **Operations are one-step flows.** Declared operations are their own part of a manifest ([`packages/entities/CONVENTIONS.md`](https://github.com/coasys/we/blob/4f8edd208134517666fa37cd31372a9f5db1b524/packages/entities/CONVENTIONS.md), "Declaring an operation"; `CORE_MANIFEST.operations`), registered per bundle ([`packages/app-shell/src/shared/bundles/bundleOperations.ts`](https://github.com/coasys/we/blob/4f8edd208134517666fa37cd31372a9f5db1b524/packages/app-shell/src/shared/bundles/bundleOperations.ts); [`bundlePieces.ts:47`](https://github.com/coasys/we/blob/4f8edd208134517666fa37cd31372a9f5db1b524/packages/app-shell/src/shared/bundles/bundlePieces.ts#L47)). Workflows are separate (`docs/spec/workflows/`). *Change:* none to declared operations: they map 1:1 to operations (§4.7), and the rules of space-policy.md, "Operations and the write check", carry over unchanged. Running one also writes a flow receipt that the writes link to. An operation may gain a consensus rule, and then becomes propose → votes → anyone completes. Workflows write only at completion (`ON_COMPLETE`), through a receipt.
2. **Themes travel in bundles.** `BundlePieces.themes` ([`packages/app-shell/src/shared/bundles/bundlePieces.ts:40`](https://github.com/coasys/we/blob/4f8edd208134517666fa37cd31372a9f5db1b524/packages/app-shell/src/shared/bundles/bundlePieces.ts#L40)), and the boot snapshot keeps installed themes per bundle ([`bundles/bootSnapshot.ts:42`](https://github.com/coasys/we/blob/4f8edd208134517666fa37cd31372a9f5db1b524/packages/app-shell/src/shared/bundles/bootSnapshot.ts#L42)). *Change:* publish themes on their own. A bundle's views keep `themeId` as a suggestion ([`docs/spec/template/README.md`](https://github.com/coasys/we/blob/4f8edd208134517666fa37cd31372a9f5db1b524/docs/spec/template/README.md), already "never a setting").
3. **`can()` is judged in the host.** [`packages/app-shell/src/shared/sources/can.ts`](https://github.com/coasys/we/blob/4f8edd208134517666fa37cd31372a9f5db1b524/packages/app-shell/src/shared/sources/can.ts) calls `canFrom` in [`shared/spacePolicy.ts`](https://github.com/coasys/we/blob/4f8edd208134517666fa37cd31372a9f5db1b524/packages/app-shell/src/shared/spacePolicy.ts). The write check is registered by the host (`createPolicyCheck`, `registerEntityWriteCheck`), not judged by the backend. The decision record says "Revisit when a backend can judge writes itself". *Change:* once AD4M item 1 lands, the AD4M backend judges, and `can()`/`why()` read `/CAN` from the scope. Keep the host's evaluator for draft policies passed in by a template.
4. **Agreement is beside the policy.** The `needs-agreement` rule and `AGREEMENT_FIELDS` ([`docs/architecture/space-policy.md`](https://github.com/coasys/we/blob/4f8edd208134517666fa37cd31372a9f5db1b524/docs/architecture/space-policy.md), "A task's agreement") guard a task's state with fields on `TaskState` (`approvals`, `approverKind`). *Change:* express agreement as a flow with a consensus rule (§4.4). `needs-agreement` stays as the refusal for a direct write into such a state.
5. **No flow actions in the policy.** We's actions are per record type (`T.create`, `T.edit`, …). *Change:* add `F.start`, `F.t.propose`, `F.t.vote`, `F.complete` and the `F.*` wildcard (§7.2) to the profile and the vectors.
6. **No `Bundle.install` action.** Installing a bundle is not judged by the policy. *Change:* add it as a governance action.
7. **Role and RoleGrant are already record types.** `Role` ([`packages/entities/src/manifest/Role.ts`](https://github.com/coasys/we/blob/4f8edd208134517666fa37cd31372a9f5db1b524/packages/entities/src/manifest/Role.ts): `slug`, `name`, `description`) and `RoleGrant` ([`manifest/RoleGrant.ts`](https://github.com/coasys/we/blob/4f8edd208134517666fa37cd31372a9f5db1b524/packages/entities/src/manifest/RoleGrant.ts): `role` as a slug, `agent`, `revokedAt`, never deleted) are core entities, and `Policy`, `Role`, `RoleGrant` are the protected set ([`src/operations/values.ts:34`](https://github.com/coasys/we/blob/4f8edd208134517666fa37cd31372a9f5db1b524/packages/entities/src/operations/values.ts#L34), `PROTECTED_ENTITIES`). This is §6.1 almost as is. *Change:* (a) recognise them by anchor instead of the `we://flag` predicate each carries (`flag: { predicate: 'we://flag', value: 'we://role_grant' }`, the same for `we://role` and `we://policy`); (b) give them the `core:` anchors; (c) `RoleGrant.role` is a slug, here a relation to the `Role` instance: keep the slug as the stable key or move to the relation; (d) add `Wiring` to the protected set.
8. **Bundles declare no role slots and nothing is wired.** A bundle cannot say which roles its workflows need, and install does not report them. *Change:* add `needsRoles` (slot, hint) to the bundle manifest, a `Wiring` record, a wiring step in install and in the social DNA editor, and `UNWIRED` in the install report (§11.7).
9. **Instances are found by flag.** Every core entity carries a `we://flag` link with a fixed value, and queries look for it. *Change:* find instances by class anchor and required predicates (§3.2). The flag can stay as a redundant link during migration; it is not part of the shape.

10. **A task has a status field.** We's `TaskBlock` declares `status` as a stored property (predicate `we://status`, options `todo`, `doing`, `done`, default `todo`, vocabulary `taskState`: [`packages/entities/src/manifest/TaskBlock.ts:112`](https://github.com/coasys/we/blob/4f8edd208134517666fa37cd31372a9f5db1b524/packages/entities/src/manifest/TaskBlock.ts#L112)). A community's own states are `TaskState` records ([`manifest/TaskState.ts`](https://github.com/coasys/we/blob/4f8edd208134517666fa37cd31372a9f5db1b524/packages/entities/src/manifest/TaskState.ts)), and a board column binds to a slug. Any member who may edit a task can set its status, and agreement is checked beside it (item 4). *Change:* by the status rule (§2.3), drop `status` from the shape. A space's task states become the `STATE`s of its task flow; a `TaskState` record maps to a `STATE`, keeping its slug as the name. A board reads `$run/STATE` (§5.4). A run always starts in the `INITIAL` state (§4.5), so a stored `status` cannot become a run state by itself. During migration a board shows such a task as not started, labelled with its old status, until the group moves it through the flow.

---

## 14 · Open questions

1. **Flows: still to design** (§4.9): deadlines, a run that moves back after completion, duplicate receipts, completion writes on the flow's authority.
2. **`EVERY` and `RATIO` with changing holders.** The count of holders is taken at the time the rule is tested. A grant revoked between two votes changes the threshold. Is that wanted, or should the count be taken at the proposal?
3. **Judging at the statement's own moment.** Grants, votes and policy versions are judged by the time in their provenance. The writer chooses it, so a demoted agent can backdate. We's policy spec has the same open question. Causal position (what the writer had seen) fixes it, and needs the statement to name it.
4. **Policy changes through a flow.** A flow's completion writes may not touch `Policy`. A group that adopts a new policy by a "Decision" flow still needs one agent with `Policy.edit` to write it. Should a flow's completion be allowed to hold `Policy.edit` when the policy names that flow?
5. **Suggested policy in a bundle.** A bundle cannot carry policy. Should it carry a `SUGGESTED_POLICY` that the install screen offers and the group adopts with `Policy.edit`?
6. **Default wiring.** Slots are local and wired by the space (§11.9), so two bundles' `reviewer` never collide. Should a host wire a slot to a role with the same slug without asking, or always ask? And should a bundle be able to suggest a well-known role anchor for a slot?
7. **Completion writes that exist before completion.** AD4M binds outputs that already exist (`outputs_hash`); this draft writes them at completion. Should a flow be able to declare both?
8. **Advisory votes.** Should a vote that does not count be offered at all? This draft offers it with `COUNTS ( NO )` and lets the view decide.
9. **Richer conditions.** `WHEN` holds equality only, as in We. A Semtrex pattern would serve queries, guards and policy with one grammar, and changes the judgement.
10. **Expression language.** A small inert expression language sits beside Semtrex for computed values (`EXPR "…"`). Should values be Semtrex and tree functions only?
11. **Host geometry.** `chromeReserve`, `frame` and `edges` are left to the host. Should a host-neutral form exist?
12. **Boot screen.** A bundle can replace a host's sign-in screen today. It runs before an agent exists, so no scope and no `/CAN`. Is it part of a bundle or of a host profile?
13. **Host module actions.** Some host actions are not data (open a board, export a transcript). Here they are `CALL`s on a profile. Should each be a profile member with a versioned name, or a language?
14. **Localisation.** Proposal: `TEXT ( LANG "en" "…", LANG "de" "…" )` wherever a literal stands, and `$locale`. Not specified.
15. **Component languages.** What is the tree form of a component itself? A component may need code, which then lives in a language the host trusts.
16. **Bundle dependencies.** Version ranges across bundles, and two installed bundles that give the same anchor different structures (one says `title` is required, the other not). Which `VALIDATE` wins at the write?
17. **Pagination of `/CAN`** for nodes with many proposals.
18. **Default anchors and renames.** A derived anchor changes when a name changes (§3.1). Should a new version have to write the old anchor out, or should `SUPERSEDES` carry a rename map?
19. **Wiring through a flow.** A wiring is kept in versions and judged like the policy. Should a wiring change be able to go through a flow, as open question 4 asks for the policy?
20. **One open run per flow.** This draft says an instance has at most one open run of a flow, and the earliest `RUN` counts (§2.3). Should a flow be able to allow several (a task reviewed twice in parallel)?
21. **Choosing the flow of a `FOR FLOW *` view.** The slot or the host gives the flow (§5.3). Should a view be able to show several flows at once, for example one board per flow on one instance's shape?

---

<div class="kw">

## 15 · Keywords

| Keyword | Meaning | § |
|---|---|---|
| perspective | one agent's copy of a shared space: bundles plus the space's own parts | 0 |
| scope | the runtime part that holds a perspective, answers reads and judges writes | 0 |
| host | the app between a person and the scope (We, an AI agent). Draws views, passes signals | 0 |
| bundle | a signed package of definitions: shapes, flows, views, role slots | 0, 11 |
| local bundle | the bundle that holds what a space makes by hand | 0 |
| tree | `( SYMBOL, ?VALUE, *TREE, ?PROVENANCE )`, written `X ( A, B )` | 1.1 |
| pattern | a Semtrex query over trees, written `/X(…)` | 1.1 |
| provenance | author, time, host and proof of a node; tested with `{by:…}`, `{at…}`, `{level…}` | 1.2 |
| `ASK`, `EMIT`, `DESCRIBE`, `SIGNAL`, `RESOLVE` | the five signals: read, write, explain, send unstored, fetch | 1.3 |
| `SHAPE` | what a thing is: a named pattern of properties and relations | 3 |
| `PROPERTY`, `RELATION` | a value of a shape; a link to instances of another shape | 3 |
| `ANCHOR` | the global name of a symbol, an IRI. Default: namespace + name | 3.1 |
| namespace | the bundle's IRI prefix for default anchors | 3.1, 11.3 |
| instance | data that fits a shape, found by its anchors | 3.2 |
| `FLOW` | a state machine an instance moves through | 4 |
| `STATE`, `INITIAL`, `FINAL` | a state of a flow; where a run starts; where it can complete | 4.1 |
| `TRANSITION` | an allowed move from a state to a state. Writes nothing | 4.1 |
| `REQUIRES`, `GUARD`, `BY` | pattern tests on a state or a move; who may propose | 4.2 |
| `CONSENSUS` | who must agree before a move is taken | 4.4 |
| run (`RUN`) | one flow on one instance, filled with signed statements | 4.5 |
| `PROPOSAL`, `VOTE` | a signed request to take a move; a signed answer to it | 4.3 |
| reduce | compute a run's state from its statements. Never stored | 4.5 |
| flow receipt | the signed record of a finished run, minted by anyone | 4.6 |
| `ON_COMPLETE WRITES` | the writes that land with the receipt | 4.6 |
| `OPERATION` | a flow with one step: a named set of writes | 4.7 |
| status rule | an instance's state comes only from its run; no status field | 2.3 |
| `VIEW`, `FRAGMENT` | a view shows a set and fills a slot; a fragment shows one thing | 5.1 |
| `APP`, `SPACE`, `PAGE` | the other levels of a view tree | 5.2 |
| `SLOT`, `SLOT_OUTLET` | where a view goes; where a level offers room | 5.2 |
| `FOR` | what a view is about: `/X`, `EACH /X`, `FLOW "…"` or `*`, `RUN` | 5.3 |
| `SHOW` | draw a node with a matching fragment | 5.3 |
| `$this`, `$all`, `$flow`, `$run` | the bindings of the four `FOR` forms | 5.3, 5.4 |
| `EACH`, `ONE` | a live read in a view: many matches, or one | 5.7 |
| `DO`, `SEND`, `PICK` | what an event does; send a `/CAN` op; take the first match | 5.9 |
| `DRAGGABLE`, `DROP_OK` | drag and drop props | 5.9 |
| `/CAN` | the scope's answer to "what can I do here, now?" | 9 |
| `ACTION`, `CLOSED`, `OP` | an open action; a closed one with its reason; the write with holes | 9.2 |
| role, role slot (`@X`) | a named position of a space; a bundle's name for one | 6, 6.4 |
| grant (`RoleGrant`) | a statement that an agent holds a role, from when to when | 6.2 |
| wiring | which space role fills a bundle's slot | 11.9 |
| policy | who may make which write, in versions | 7 |
| refusal | the answer to a write that is not allowed, with a `KIND` | 7.5 |
| theme | how views look, chosen per space or agent | 10 |

</div>

