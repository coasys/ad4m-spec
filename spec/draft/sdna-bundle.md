# Social DNA and Social DNA bundles, in agent-centric semantic trees

<p class="sub"><b>Working draft.</b> Not final. The notation is not parsed by any tool yet. 14 Dec 2026.</p>

This document specifies **social DNA**: the shapes, flows, governance and views that make a shared space work. It also specifies the **social DNA bundle**: one signed tree that carries all of them, with what they need, so that any runtime and any host can install and run it.

Everything here is a semantic tree or a Semtrex pattern over semantic trees, as in [spec.md](spec.md) and [../API.md](../API.md). Nothing in this document needs code to be shipped with a bundle.

---

## 0 · The parts, and how they work together

```
BUNDLE                                              one signed tree, one address
  HEADER          name, version, supersedes
  SYMBOLS         the symbols it uses, each with an IRI
  SHAPE *         what things are                         §2
  FLOW *          how things move, and who must agree      §3
  OPERATION *     a named write of several trees            §3.7
  GOVERNANCE      who may do what                           §4
  VIEW *          how things are shown and used             §6
  THEME *         how views look
  SEED *          trees written when a space is created
  NEEDS           languages, components, profiles, bundles  §7.3
```

The parts have one job each. They meet at the scope:

1. **Shapes** say what a thing is. A view reads things through shapes. A flow moves things of a shape.
2. **Flows** say how a thing moves from state to state, what must be true first (guards), and who must agree (consensus rules).
3. **Governance** says which agents may do which action.
4. **The scope** runs shapes, flows and governance. It checks every write against them.
5. **Capability discovery** (`/CAN`) is the scope's answer to "what can I do here, now?". It comes from flows and governance together (§5).
6. **Views** show data (ASK with patterns) and offer actions (what `/CAN` gives). A view never holds a rule. A view names the components it uses.
7. **The bundle** packs it all, says what it needs from outside, and is signed by its author (§7).

```
     VIEW ──ASK pattern, LIVE──────────────►  SCOPE  ◄── SHAPE, FLOW, GOVERNANCE
       │                                        │          (installed from a BUNDLE)
       ├──ASK /CAN(AT=<node>) ─────────────────►│  computes from flows + governance
       │◄── ACTION ( NAME, OP … ) ──────────────┤
       └──EMIT <OP with holes filled> ─────────►│  checks again, writes, signs
```

A host (We, the Coasys app, a Moss tool, an AI agent) is only the thing in between. It passes signals on and draws components. So a view works the same in every host that speaks the five signals.

---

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
X{distinct:by}                               count authors, not statements   (new, §3.4)
```

`LEVEL` is `unsigned < hosted < signed < verified`. A clause list joined by `,` must all hold.

`@ROLE` means: an author who holds the role now. The scope runs the role pattern of governance (§4.2) to decide.

### 1.3 The five signals

`ASK` reads, `EMIT` writes, `DESCRIBE` explains, `SIGNAL` sends a message that is not stored, `RESOLVE` fetches by address. Every answer is `MATCHES`, `RECEIPT`, `DESCRIPTION`, `REFUSAL` or the fetched tree. Social DNA adds no signal. It adds trees that these signals carry.

---

## 2 · Shapes

A shape says what an instance is. It is a pattern with names and types.

```
SHAPE
  NAME   "Task"
  CLASS  <https://coasys.org/sdna/task#Task>
  HINT   "A piece of work the group tracks."
  PROPERTY ( NAME "title", TYPE string, REQUIRED, READ latest,
             VALIDATE ( MAX_LENGTH 200 ) )
  PROPERTY ( NAME "pr",    TYPE address, RESOLVE_VIA <language> )
  PROPERTY ( NAME "due",   TYPE time )
  RELATION ( NAME "comments", SHAPE "Comment", MANY )
  RELATION ( NAME "assignee", SHAPE "Agent", ONE )
```

| Child | Meaning |
|---|---|
| `NAME` | the name in this bundle |
| `CLASS` | the IRI. Two bundles with the same `CLASS` mean the same thing |
| `PROPERTY` | a value: `TYPE string \| number \| boolean \| time \| address \| tree` |
| `RELATION` | a link to instances of another shape, `ONE` or `MANY`, ordered with `ORDERED` |
| `READ` | the reading rule when several agents wrote a value: `latest`, `mine`, `agreement`, `all` |
| `VALIDATE` | rules a write must pass: `REQUIRED`, `MIN`, `MAX`, `MAX_LENGTH`, `MATCHES <regex>`, `ONE_OF` |
| `RESOLVE_VIA` | the language that holds the value behind an address |
| `HINT` | plain text for people and AI agents |

**The instance pattern.** Every shape is also a pattern. `/TASK(TITLE, ?PR, ?DUE, *COMMENTS)` finds every Task. A scope finds instances by structure and by `CLASS`. It needs no marker on the data. Two versions of a bundle find the same data if its structure fits.

**Validation is the scope's.** `VALIDATE` is checked on every EMIT. A view can read it to build a form (§6.9), but the scope is the check.

---

## 3 · Flows

A flow says how an instance moves. It is a state machine whose guards and consensus rules are patterns over the scope.

### 3.1 The definition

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
  TRANSITION ( NAME "start",   FROM "todo",        TO "in progress",
               BY @MEMBER )
  TRANSITION ( NAME "submit",  FROM "in progress", TO "review",
               BY $this/ASSIGNEE )
  TRANSITION ( NAME "approve", FROM "review",      TO "done",
               CONSENSUS ( AT_LEAST 2, OF @REVIEWER ),
               WRITES ( UPDATE ( INSTANCE $this, SET ( DONE_AT $now ) ) ) )
  TRANSITION ( NAME "drop",    FROM *,             TO "dropped",
               CONSENSUS ( ALL_OF ( AT_LEAST 1, OF @LEAD ), NO_VETO ( OF @MEMBER ) ),
               WINDOW ( OPEN_FOR P3D ) )
```

| Part | Meaning |
|---|---|
| `STATE` | a state. One is `INITIAL`. `FINAL` states have no way out |
| `REQUIRES` on a state | a guard: the instance must match this pattern to enter the state |
| `TRANSITION` | an allowed move with a `NAME`, `FROM` (a state or `*`) and `TO` |
| `BY` | who may propose the move (a provenance clause target) |
| `GUARD` on a transition | a pattern over the scope that must match when the move is taken |
| `CONSENSUS` | who must agree before the move counts. No `CONSENSUS` = the proposal alone counts |
| `WINDOW` | when votes count |
| `WRITES` | what the move writes, as EMIT trees with holes |

### 3.2 Requirements and guards

A requirement is a Semtrex pattern. It is run against the scope with these names bound:

| Name | Bound to |
|---|---|
| `$this` | the instance the run is on |
| `$run` | the run tree |
| `$self` | the agent who proposes or votes |
| `$scope` | the scope |
| `$now` | the time of the statement being checked |

Examples:

```
REQUIRES /TASK(PR)                                         the task has a PR link
REQUIRES /TASK(ASSIGNEE)                                   somebody is assigned
GUARD    $this/COMMENTS/COMMENT{by:@REVIEWER}              a reviewer commented
GUARD    NONE $scope/%TASK(PARENT=$this, ~STATE="done")    no open subtask
GUARD    $this/PR{level>=verified}                         the PR link is verified
GUARD    $self/ROLE_GRANT(ROLE="lead"){at<$run/STARTED}    a lead since before the run started
```

`NONE p` holds when `p` has no match. `ALL ( p, q )` and `ANY ( p, q )` combine guards.

`BY` is a short form of a guard on the proposer: `BY @MEMBER` is `GUARD $self{by:@MEMBER}`.

**When guards are checked.** A guard is checked when a proposal is made **and** when the run is reduced (§3.5). If the instance stops matching before the consensus is met, the move is not taken.

### 3.3 Votes are signed statements

A run is filled with statements. Each is a tree with the author's provenance:

```
PROPOSAL ( RUN <run-1>, TRANSITION "approve", ?RATIONALE "…" )   {by:did:carol, at:T1, level:signed}
VOTE     ( PROPOSAL <p-1>, VALUE accept )                         {by:did:alice, at:T2, level:signed}
VOTE     ( PROPOSAL <p-1>, VALUE reject )                         {by:did:dan,   at:T3, level:signed}
VOTE     ( PROPOSAL <p-1>, VALUE abstain )
```

- `VALUE` is `accept`, `reject` or `abstain`.
- The proposer's proposal is also an `accept` vote by the proposer.
- An agent's last vote on a proposal counts. Taking a vote back is a `VOTE` with `VALUE withdrawn`, or deleting one's own statement.
- Only votes at level `signed` or higher count, unless the flow says `MIN_LEVEL hosted`.
- A vote by an agent who does not match the rule's `OF` pattern **at the time of the vote** does not count.

### 3.4 Consensus rules

A consensus rule is a test over the set of votes on one proposal. Each form below is a short name for a Semtrex count. `V` stands for the votes on the proposal: `$run/PROPOSAL(ID=$p)/VOTE`.

| Form | Meaning | As a pattern count |
|---|---|---|
| `AT_LEAST n, OF who` | quorum: n distinct agents of `who` accept | `count( V(VALUE=accept){by:who, distinct:by} ) >= n` |
| `ALL_OF who` | every agent who holds `who` accepts | `count(accept by who) = count( $scope/%ROLE_GRANT(ROLE=who){distinct:AGENT} )` |
| `RATIO r, OF who` | threshold: a share of `who` accepts | `count(accept by who) >= r × count(who)` |
| `MAJORITY, OF who` | more accept than reject | `count(accept by who) > count(reject by who)` |
| `NO_VETO ( OF who )` | nobody in `who` rejects | `NONE V(VALUE=reject){by:who}` |
| `ALL_OF ( r1, r2 … )` | every rule holds | and |
| `ANY_OF ( r1, r2 … )` | one rule holds | or |
| `NONE` | no vote needed beyond the proposal | `AT_LEAST 1, OF BY` |

`who` is a role (`@REVIEWER`), an agent (`"did:…"`), `$this/ASSIGNEE`, `@MEMBER` or a pattern that captures agents (`/TEAM(NAME="core")/MEMBER(<a: AGENT>)`).

**Time windows.** `WINDOW` limits which votes count:

```
WINDOW ( OPEN_FOR P7D )            votes count until 7 days after the proposal
WINDOW ( NOT_BEFORE P1D )          the move cannot be taken earlier than 1 day after the proposal
WINDOW ( CLOSES "2026-12-31T00:00:00Z" )
```

A rule with `NOT_BEFORE` is met at the later of: the time the count holds, and the time the window allows. With `OPEN_FOR`, a vote after the window does not count, and a proposal whose rule is not met by then is **expired**.

**Two worked rules.**

Quorum of reviewers, no veto by the lead, at least one day of discussion:

```
CONSENSUS ( ALL_OF ( AT_LEAST 2, OF @REVIEWER ), NO_VETO ( OF @LEAD ) )
WINDOW    ( NOT_BEFORE P1D, OPEN_FOR P14D )
```

Two thirds of all members, for a change to governance:

```
CONSENSUS ( RATIO 0.67, OF @MEMBER )
WINDOW    ( OPEN_FOR P7D )
MIN_LEVEL verified
```

### 3.5 The run tree and how it is reduced

A **run** is the flow definition with its open slots filled by statements from many agents. No agent owns it. Every peer reduces it from the statements it holds. Two peers with the same statements MUST get the same state.

```
RUN                                         {by:did:carol, at:T0}
  FLOW     <flow address>#Delivery
  INSTANCE <task-1>
  PROPOSAL ( ID p-0, TRANSITION "start" )   {by:did:carol, at:T0}
  PROPOSAL ( ID p-1, TRANSITION "submit" )  {by:did:carol, at:T1}
  PROPOSAL ( ID p-2, TRANSITION "approve" ) {by:did:carol, at:T2}
    VOTE ( VALUE accept )                   {by:did:alice, at:T3}
    VOTE ( VALUE accept )                   {by:did:bob,   at:T4}
```

Reduction:

1. Start in the `INITIAL` state, at the time of the `RUN` statement.
2. In the current state `S`, take every proposal whose transition has `FROM S` (or `FROM *`).
3. For each, find the **time it is met**: the earliest time at which its guards match and its consensus rule holds over the votes up to that time, inside its window.
4. Take the proposal that is met earliest. Ties: by time, then by target state name, then by proposal ID.
5. The transition's `WRITES` take effect at that time (§3.6). Move to its `TO` state. A proposal that was used is not used again.
6. Repeat from step 2, but only with times after the move.
7. Stop when no proposal is met. That state is the **state of the run**.

The state is never stored. If a vote is withdrawn, the reduction runs again, and the run can move back. Writes that a move made are then undone the same way (§3.6).

Ask for the state:

```
ASK ( PATTERN /RUN(INSTANCE=<task-1>, <s: STATE>, *<p: PROPOSAL>), LIVE )
→ MATCHES ( MATCH ( INSTANCE <run-1>, SHAPE "RUN",
    s ( STATE "done" ),
    p ( PROPOSAL ( ID p-2, TRANSITION "approve", STATUS met, MET_AT T4,
                   COUNT ( ACCEPT 2, REJECT 0, NEED 2 ) ) ) ) )
```

`STATUS` is `open`, `met`, `expired`, `superseded` (another move left the state first) or `blocked` (a guard fails).

Start a run, propose, vote:

```
EMIT ( CREATE ( RUN ( FLOW "Delivery", INSTANCE <task-1> ) ) )    → RECEIPT ( ID <run-1> )
EMIT ( PROPOSE ( RUN <run-1>, TRANSITION "approve", ?RATIONALE ) )  → RECEIPT ( ID <p-2> )
EMIT ( VOTE ( PROPOSAL <p-2>, VALUE accept ) )                      → RECEIPT
```

Refusals: `not-allowed PROPOSE` (BY or GUARD fails; `WHAT` points to the failing pattern), `invalid PROPOSE/TRANSITION` (no such move from the current state), `not-allowed VOTE` (window closed).

### 3.6 What a transition writes

`WRITES` holds EMIT trees with holes. The holes are filled from the bound names and from the proposal's `OUTPUTS`:

```
TRANSITION ( NAME "approve", FROM "review", TO "done",
  WRITES (
    UPDATE ( INSTANCE $this, SET ( DONE_AT $met_at ) ),
    CREATE ( SHAPE "Changelog", TEXT $proposal/OUTPUTS/TEXT, ON $this ) ) )
```

Rules:

- The writes are **derived statements**. Their provenance is `AUTHOR $run`, `DERIVED_FROM ( PROPOSAL <p>, *VOTE )`. No agent signs them. Each peer computes them in the reduction. Their level is the lowest level among the votes that met the rule.
- A reader sees them as normal trees. A pattern can ask `{by:$run}` to find them.
- If the run moves back, the derived statements of the undone move are gone.
- `WRITES` may only touch `$this`, its relations, and new instances. A bundle validator refuses others.

### 3.7 Operations: a flow with no states

An **operation** is a named write of several trees, with parameters. It is a flow with one transition and no states. We has this today as declared operations.

```
OPERATION
  NAME   "Vote in poll"
  FOR    /POLL
  PARAM  ( NAME "option", TYPE address, REQUIRED )
  BY     @MEMBER
  GUARD  $this/OPTION(ID=$param/option)
  WRITES (
    DELETE ( %VOTE(POLL=$this){by:$self} ),
    CREATE ( SHAPE "PollVote", POLL $this, OPTION $param/option ) )
```

An operation is run with `EMIT ( RUN_OPERATION ( NAME "Vote in poll", ON <poll-1>, PARAMS ( OPTION <o> ) ) )`. The scope runs it in one batch, signed by the caller. The `WRITES` list is closed, so a reader can tell what an operation may write before it runs.

### 3.8 Worked example: a decision with a veto and a window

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
               CONSENSUS ( ALL_OF ( RATIO 0.5, OF @MEMBER ), NO_VETO ( OF @STEWARD ) ),
               WINDOW ( NOT_BEFORE P2D, OPEN_FOR P10D ),
               WRITES ( UPDATE ( INSTANCE $this, SET ( ADOPTED_AT $met_at ) ) ) )
  TRANSITION ( NAME "reject", FROM "open",  TO "rejected",
               CONSENSUS ( ANY_OF ( MAJORITY, OF @MEMBER ), ( AT_LEAST 1, OF @STEWARD ) ) )
```

`$this{by:^}` means: the author of the instance. A space has 6 members, one of them a steward. Alice opens the document on Monday. By Tuesday, 4 members accept "adopt". The rule's count holds, but `NOT_BEFORE P2D` keeps it closed until Wednesday. On Wednesday morning the steward rejects "adopt": `NO_VETO` fails, so "adopt" is not met. The same reject is not a vote on "reject" (a vote is on one proposal). If the steward also proposes "reject", that proposal is met at once (`AT_LEAST 1, OF @STEWARD`), and the run ends in "rejected".

---

## 4 · Governance

Governance says which agent may take which action. It is a tree in the bundle and becomes the scope's policy at install. The group can change it later through a flow.

### 4.1 Actions have names

Every action has a name from the social DNA. Nobody invents them:

| Source | Action names |
|---|---|
| a shape `Task` | `Task.create`, `Task.update`, `Task.delete`, `Task.<relation>.add`, `Task.<relation>.remove` |
| a flow `Delivery` | `Delivery.start` (create a run), `Delivery.<transition>.propose`, `Delivery.<transition>.vote` |
| an operation | `<operation name>` |
| the scope | `Policy.amend`, `Bundle.install`, `Role.grant`, `Role.revoke` |

### 4.2 The policy tree

```
GOVERNANCE
  ROLE ( NAME "reviewer", HINT "Approves finished work." )
  ROLE ( NAME "lead" )
  ROLE ( NAME "muted" )
  MEMBER /MEMBERSHIP(<a: AGENT>)                         who @MEMBER is
  ALLOW ( ACTION "Task.create",      BY @MEMBER )
  ALLOW ( ACTION "Task.update",      BY $this{by:^} )
  ALLOW ( ACTION "Task.update",      BY @REVIEWER,
          WHEN /UPDATE(SET(~TITLE)) )                    reviewers may not change the title
  ALLOW ( ACTION "*.create",         BY @MEMBER, EXCEPT @MUTED )
  ALLOW ( ACTION "Delivery.*",       BY @MEMBER )
  ALLOW ( ACTION "Role.grant",       BY @LEAD )
  AMEND ( FLOW "Decision" )                              how the policy is changed
```

Rules:

- **Allow only.** An action that no `ALLOW` matches is closed. `EXCEPT` removes agents from one `ALLOW`.
- **`BY`** is a provenance target: a role, `$this{by:^}` (the instance's author), an agent, or a pattern.
- **`WHEN`** is a pattern over the EMIT tree itself. It narrows what the action may write.
- **Roles are statements.** `ROLE_GRANT ( ROLE "reviewer", AGENT <did> )` by an agent whom `Role.grant` allows. `@REVIEWER` is: an agent with a live grant.
- **Wildcards never reach the scope actions.** `*.create` does not cover `Policy.amend` or `Bundle.install`.
- **Governance and flows add up.** A flow move needs both: the `ALLOW` for `<flow>.<transition>.propose` and the transition's own `BY` and `GUARD`.
- **Grants narrow agents who act for others.** A `GRANT` in an agent's home scope (spec.md §8.16) lets a bot act in that agent's name for listed actions. The bot gets the intersection.

### 4.3 Changing governance

`AMEND ( FLOW "Decision" )` says: `Policy.amend` is a move of the flow "Decision". The proposal carries the new policy in `OUTPUTS`, and the move's `WRITES` replaces the policy. So the rules about who may change the rules are themselves a flow, with a consensus rule.

---

## 5 · Capability discovery: what can I do here?

A view needs to know which actions to offer. It must not compute this itself, and it must not rely on one host. So it asks the scope.

### 5.1 The question

`/CAN` is a derived tree. The scope computes it for the agent who asks, for one node, now:

```
ASK ( PATTERN /CAN(AT=<node>, *<a: ACTION>, *<c: CLOSED>),
      ?ENVELOPE ( LIMIT n, OFFSET n ),
      ?LIVE )
```

- `AT` is any node: an instance, a run, a collection (`<channel-7>`: may I post here?), or the scope (may I create a Task? may I change the policy?).
- The answer is for the caller. There is no `AS`. A bot gets its own answer, narrowed by its grants.
- With `LIVE`, the scope sends a new answer when a vote, a role grant, the policy or the instance changes.
- `DESCRIBE ( AT <node> )` gives the node's shape, its runs and its `/CAN` in one answer.

### 5.2 The answer

```
CAN
  AT    <node>
  STATE "review"                                    if a run is on the node
  ACTION
    NAME   "Delivery.approve.vote"
    KIND   vote                                     create | update | delete | add | remove
                                                    | start | propose | vote | run
    LABEL  "approve"
    FLOW   "Delivery", TRANSITION "approve", TO "done"
    OP     EMIT ( VOTE ( PROPOSAL <p-2>, VALUE ?value ) )     a tree with holes
    PARAMS ( PARAM ( NAME "value", ONE_OF ( accept, reject, abstain ) ) )
    COUNTS ( YES, ACCEPT 1, NEED 2 )                 whether my vote counts, and the tally
    CONFIRM                                          the host asks before sending (delete, irreversible)
    BECAUSE ( RULE <address of the ALLOW>, RULE <address of the TRANSITION> )
  CLOSED
    NAME   "Task.delete"
    REASON ( KIND not-allowed, RULE …, ?MISSING <pattern> )
```

`REASON/KIND`:

| Kind | Meaning |
|---|---|
| `not-allowed` | no `ALLOW` matches, or `EXCEPT` removes the agent |
| `wrong-state` | the run is not in the transition's `FROM` state |
| `requires` | a guard or `REQUIRES` fails; `MISSING` is the pattern that must match |
| `role` | the agent does not match `BY` or the consensus `OF` |
| `level` | the agent's statements are below the flow's minimum level |
| `window` | the voting window is not open, or has closed |
| `grant` | the agent acts for another, and no grant covers this |

### 5.3 How the scope computes it

1. **Candidates.** From the shapes of the node (`create`, `update`, …), the runs on it (open transitions, open proposals), the flows whose `FOR` it matches (`start`), and operations whose `FOR` it matches.
2. **Flow checks.** For each flow candidate: the current state, `BY`, `GUARD`, `REQUIRES` of the target, `WINDOW`.
3. **Governance.** For each candidate: an `ALLOW` that matches, with `WHEN` folded into the `OP` (fields it forbids are left out of the holes).
4. **Agent.** Grants and level.

The open ones become `ACTION`, the rest `CLOSED`.

### 5.4 Rules

1. The scope MUST compute `/CAN` from the same rules it uses to check writes. They cannot disagree.
2. An `ACTION`'s `OP`, with its holes filled, MUST be accepted if nothing changed in between. `/CAN` is advice; the write is the check.
3. `CLOSED` is optional. A view that does not ask for it does not get it.
4. `/CAN` is never stored and never synced.
5. A host MAY hide actions. It MUST NOT add actions that `/CAN` did not give.

### 5.5 Worked example

Run `<run-1>` of "Delivery" on `<task-1>` is in "review". Carol proposed "approve" (`p-2`). Alice holds `reviewer`. Dan is a member. Erin is a member and holds `muted`.

Alice asks:

```
ASK ( PATTERN /CAN(AT=<task-1>, *<a: ACTION>, *<c: CLOSED>) )
→ CAN ( AT <task-1>, STATE "review",
    ACTION ( NAME "Delivery.approve.vote", KIND vote, LABEL "approve",
             OP EMIT ( VOTE ( PROPOSAL <p-2>, VALUE ?value ) ),
             COUNTS ( YES, ACCEPT 1, NEED 2 ) ),
    ACTION ( NAME "Task.update", KIND update,
             OP EMIT ( UPDATE ( INSTANCE <task-1>, SET ( PR ?pr, DUE ?due ) ) ) ),
    ACTION ( NAME "Task.comments.add", KIND add,
             OP EMIT ( CREATE ( SHAPE "Comment", TEXT ?text, ON <task-1> ) ) ),
    CLOSED ( NAME "Task.delete", REASON ( KIND not-allowed ) ) )
```

`SET` has no `TITLE` hole: the `WHEN` of the reviewer's `ALLOW` forbids it.

Dan asks. Dan may vote, because `Delivery.*` allows members. But his vote does not count toward `AT_LEAST 2, OF @REVIEWER`. So the action is open with `COUNTS ( NO, REASON ( KIND role, MISSING @REVIEWER ) )`. A view can show "your vote is advisory" or hide the button.

Erin asks: `Task.comments.add` is `CLOSED ( REASON ( KIND not-allowed, RULE <the *.create ALLOW> ) )`.

Bob, a reviewer, votes accept. The rule is met. The run is in "done". Every `LIVE` `/CAN` on `<task-1>` gets a new answer without the vote action. The views change their buttons without doing anything.

---

## 6 · Views and templates

A view is a tree that says what to draw, which data fills it, and which actions it offers. The host draws it with its components. This section covers every part of a template.

### 6.1 The view tree

```
VIEW
  NAME        "Task board"
  DESCRIPTION "Tasks in columns by state."
  ICON        "kanban"
  FORMAT      1
  ROLE        view
  FOR         /TASK
  SLOT        "main"
  NEEDS ( COMPONENT "Columns", COMPONENT "Card", PROFILE "navigation" )
  BODY
    …
```

| Child | Meaning |
|---|---|
| `FORMAT` | the view format version. A reader checks it first |
| `ROLE` | `app` (the chrome around all spaces), `space` (the layout of one space), `view` (fills one slot of a space), `fragment` (a small part, nests anywhere), `page` (a page of an app) |
| `FOR` | for a view or fragment: the shape pattern it shows. A host can offer it wherever such an instance is |
| `SLOT` | where it may go: a slot that the parent level declares |
| `NEEDS` | components, profiles and functions it uses (§6.7) |
| `BODY` | the node tree |

### 6.2 Levels and slots

The four levels nest:

```
APP ( BODY ( …, SPACE_OUTLET ) )
  SPACE ( BODY ( …, SLOT "main", SLOT "side" ) )
    VIEW ( SLOT "main", FOR /TASK, BODY … )
      FRAGMENT ( FOR /COMMENT, BODY … )
```

- A level declares slots with `SLOT_OUTLET ( NAME "main", ?ACCEPTS <shape pattern> )`.
- A view fits a slot if its `SLOT` names it and its `FOR` matches `ACCEPTS`.
- A host may also fill a slot of its own with `OUTLET ( ANCHOR "call-controls" )`. The view only names the anchor.
- **Display choice.** A bundle installed in an app says whether its space template renders every space (`DISPLAY ours`) or each space keeps its own (`DISPLAY theirs`).

### 6.3 Nodes

A node of the body is a tree:

```
Card ( KEY $task/ID, PROP ( TONE "muted" ), PROP ( GAP 2 ),
       SLOT_FILL ( NAME "header", Text ( VALUE <TITLE> ) ),
       Text ( VALUE "Due " ), Text ( VALUE <DUE> ) )
```

- The symbol is the component (`Card`, `Text`, `Button`).
- `PROP ( NAME value )` sets a prop. A value is a literal, a hole `<X>` (from the current match), an expression (§6.5) or a `DO` (§6.6).
- `SLOT_FILL` puts content in a named slot of the component.
- `KEY` names the node among its siblings. `ID` names it in the tree.
- `DEF ( NAME "taskCard", … )` at the root, and `REF "taskCard"` where it is used: a shape used more than once.

### 6.4 Data binding: ASK and LIVE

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

### 6.5 Expressions and conditions

An expression computes a value for a prop. It is total and inert: it cannot write, call an action, or loop forever.

```
PROP ( LABEL EXPR "task.title + ' (' + count(task.comments) + ')'" )
IF ( TEST <pattern or EXPR>, THEN ( … ), ELSE ( … ) )
```

- `IF ( TEST /CAN(AT=$task, ACTION(NAME="Task.update")) … )`: a test can be a pattern. It holds if the pattern has a match. This is how a view says "only if I may edit".
- Names: `$self` (the agent viewing), `$scope` (the space on screen), the `AS` names, `$local` (§6.9), and in a handler `$event` and `$result`.
- Functions: the core library (text, numbers, time, lists) every host has. Other functions are a `NEEDS FUNCTION` (§6.7).
- A failing expression gives no value. The node draws its fallback.

### 6.6 Actions: DO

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
| `CALL ( PROFILE …, NAME …, ARGS … )` | call a host action from a profile: navigate, open a panel, set the theme (§6.7) |
| `SET_LOCAL`, `TOGGLE_LOCAL`, `TOGGLE_IN`, `TOUCH`, `RESET_LOCAL`, `CALL_LOCAL` | change local state (§6.9) |
| `IF ( TEST, THEN, ELSE )` | choose a step when the event fires |

Where actions come from:

```
EACH ( PATTERN /CAN(AT=$task, *<a: ACTION(KIND={"vote","propose"})>), AS a,
       Button ( LABEL <a/LABEL>, ON ( EVENT click, DO ( SEND <a/OP> ) ) ) )
```

- Create, update and delete of a record, flow moves, votes, and operations all come as `ACTION`s of `/CAN`. A view picks the ones it wants and decides how to show them.
- A view MAY build an EMIT itself, but the scope checks it like any other. The view then loses the reasons and the live update. A validator SHOULD warn.

### 6.7 Components, catalogs and profiles

A view names what it uses. The bundle's `NEEDS` (§7.3) lists it with addresses.

| Kind | Example | How it is named |
|---|---|---|
| core component | `Column`, `Row`, `Grid`, `Card`, `Button`, `Text`, `Input`, `Select`, `Icon` | by name. Every host has the core catalog. No address needed |
| extension component | `Columns` (a kanban), `Calendar` | `COMPONENT ( NAME, ADDRESS <component language>:<cid>, ?FALLBACK "Column" )` |
| part of a module | `Board.lane` with inputs | `PART ( COMPONENT "Board", NAME "lane", INPUT ( … ) )` |
| host profile | `navigation`, `view-state`, `layout`, `presence`, `identity`, `space-settings`, `appearance` | `PROFILE ( NAME, VERSION )`. Members are read in expressions and called with `CALL` |
| host function | `calendarMonth` | `FUNCTION ( NAME, CATALOG <address> )` |

A component is published to a **component language**. Its address is how a host that lacks it gets it. A host that has a component of that name built in may use its own.

### 6.8 Routes, surfaces and panels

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

### 6.9 Local state and forms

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

### 6.10 Theme, style and motion

```
THEME ( NAME "Coasys dark", FAMILY dark, TOKEN ( COLOR_ACCENT "#5b7fd6" ), BRAND ( LOGO <address> ) )
Card ( THEME ( TONE calm ), STYLE ( BORDER_RADIUS 12 ), … )
ANIMATE ( TEST $local/open, ENTER reveal, EXIT fade, … )
```

- A bundle can carry themes. A view can suggest a theme (`THEME_REF`). The person's choice wins.
- `THEME` on a node scopes theme parameters to its subtree. The vocabulary is the core catalog's.
- `STYLE` is an escape hatch. A host MAY ignore it.

### 6.11 Safety

A view must be safe to install from a stranger. These rules hold in every host:

1. **Grants.** A view can reach only the profiles and components it was granted at install. What it was not granted is **absent**: a read gives no value, a call does nothing. No error tells it that something exists.
2. **Gestures.** A `SEND` or a `CALL` that writes or leaves the device runs only when a person acted (a press, a key, typing). Continuations (`THEN`, `ELSE`) count as part of that act. Changes to what is on screen (navigate, open a panel) are exempt. Local state is exempt.
3. **Confirmation.** An `ACTION` with `CONFIRM` is confirmed by a dialog the host draws, not the view.
4. **Protected pieces.** The credential field and the way back to the host's own views cannot be drawn, covered or read by a view.
5. **Elements and URLs.** The renderer allows only known elements and safe URL schemes.
6. **Expressions are inert** (§6.5).
7. **Scope pinning.** An `OP` acts on the scope on screen. A view cannot send it to another scope unless it was granted that.

The scope keeps its own checks. A view that breaks out of the host still cannot do more than `/CAN` allows.

### 6.12 Degradation and forks

- A component the host does not know draws its `FALLBACK`, or a missing marker. The rest of the view still draws.
- A `FORMAT` the reader does not know: it refuses the view and says so.
- A node copied from another view or module keeps `DERIVED_FROM <address>` in its provenance. Forks are views with their own author.

---

## 7 · The bundle

### 7.1 The tree

```
BUNDLE {PROVENANCE ( AUTHOR <did>, TIME …, COVERS tree, COVERED <cid>, PROOF ( … ) )}
  HEADER ( NAME "Tasks", VERSION "1.2.0", ?SUPERSEDES <address>, ?DESCRIPTION, ?ICON, ?LICENSE )
  SYMBOLS ( *SYMBOL ( NAME, IRI ) )
  *SHAPE  *FLOW  *OPERATION  ?GOVERNANCE
  *VIEW   *THEME
  *SEED ( ON create-space, <EMIT trees> )
  ?NEEDS
```

Patterns for each part:

| Part | Pattern |
|---|---|
| bundle | `/BUNDLE(HEADER, SYMBOLS, *SHAPE, *FLOW, *OPERATION, ?GOVERNANCE, *VIEW, *THEME, *SEED, ?NEEDS)` |
| a view of a role | `/BUNDLE/VIEW(ROLE=view, <n: NAME>)` |
| every component a view uses | `/BUNDLE/VIEW/%<c: COMPONENT_REF>` |

`SEED` holds trees the scope writes when a space is created from the bundle (starter content). They are signed by the agent who creates the space.

### 7.2 Symbols and names

- Each symbol has an IRI. The bundle reads as RDF: the base node is the subject, the symbol the predicate, the subtree the object.
- Names inside the bundle (`"Task"`, `"Delivery"`) are relative to the bundle's address. `<bundle address>#Task` names the shape from outside. Two bundles cannot collide.

### 7.3 Needs: languages, components, profiles, bundles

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
- A missing `LANGUAGE` or `BUNDLE` refuses the install: `REFUSAL ( KIND not-supported, WHAT "NEEDS/LANGUAGE" )`.
- A missing `COMPONENT` with a `FALLBACK` installs; the install screen says so.
- `CAPABILITY` groups are shown to the person in plain words at install. The person grants them.

### 7.4 Address and version

- A bundle is an expression in a **bundle language**. Its address is `<bundle language>:<cid of the canonical encoding of the tree>`. One address is exactly one version.
- Publish: `RESOLVE ( PUT ( LANGUAGE <bundle language>, VALUE <BUNDLE> ) )`. Fetch: `RESOLVE ( GET <address> )`.
- **Text file.** A bundle travels as a UTF-8 file in the tree notation, ending in `.sdna`. JSON is an import and export form. The CID is over the canonical encoding, not the text.
- **Version** is semver over meaning. Patch: views, themes, hints. Minor: added parts (an optional property, a state, a transition, a view). Major: removed or stricter parts (a required property, a removed state, a narrower `ALLOW`).
- **`SUPERSEDES`** points to the previous version. Two versions that supersede the same one are a fork. A scope shows both.
- Instances carry no bundle version. Data written under 1.1 is found by 1.2 if its structure fits.

### 7.5 Signature and levels

The root's provenance covers the whole tree (`COVERS tree`). One signature proves every part.

| Level | When | The scope |
|---|---|---|
| `verified` | the signature checks and the author resolves through the agent language | installs it if governance allows |
| `signed` | the signature checks | installs it only if the policy allows unverified authors |
| `hosted` | it came from a store that is not agent-centric, with `VIA <store>` | the same, and the install screen says "from `<store>`, not signed by its author" |
| `unsigned` | none | refused by default |

Parts added later (a view a group adds) are statements of their own authors.

### 7.6 Install and upgrade

```
EMIT ( INSTALL ( BUNDLE <address>, ?DISPLAY ours|theirs ) )
→ RECEIPT ( ID <installation> )
| REFUSAL ( KIND not-allowed,   WHAT "INSTALL" )            Bundle.install not allowed
| REFUSAL ( KIND not-supported, WHAT "NEEDS/LANGUAGE" )
| REFUSAL ( KIND invalid,       WHAT "BUNDLE/FLOW/TRANSITION/WRITES" )

EMIT ( INSTALL ( BUNDLE <new>, REPLACES <old> ) )          upgrade
EMIT ( UNINSTALL ( BUNDLE <address> ) )

DESCRIBE → DESCRIPTION ( SOCIAL_DNA ( *INSTALLED ( BUNDLE, VERSION, BY, AT ) ), CAPABILITY "CAN", … )
```

- Install writes the shapes, flows, operations and views into the scope's social DNA, each with the bundle as its source. The bundle's governance becomes the policy if the scope has none.
- On upgrade, the person is asked only about what is new: new needs, new capability groups.
- Uninstall removes the social DNA. It does not remove instances.

### 7.7 Views as statements, and editing them

An installed view is a statement in the scope, like any instance. A group can edit it:

```
EMIT ( UPDATE ( INSTANCE <view>, SET ( BODY … ), IF_VERSION <v> ) )
```

`IF_VERSION` makes the write fail with `REFUSAL ( KIND already-exists, WHAT "UPDATE/IF_VERSION" )` if somebody else saved first. The view's edits are governed like any other: `View.update` is an action.

---

## 8 · By receptor

| Receptor | Shapes | Flows | Governance | Views | Bundle |
|---|---|---|---|---|---|
| **AGENT** | — | signs proposals and votes | holds role grants; gives grants to bots | is `$self`; grants capabilities at install | signs as author; installs |
| **PERSPECTIVE** (scope) | checks writes; answers ASK | reduces runs; runs guards and writes | checks every write; computes `/CAN` | stores views as statements | installs; answers DESCRIBE |
| **LANGUAGE** | resolves `RESOLVE_VIA` values | — | — | holds components (component language) | holds bundles (bundle language) |
| **HOST** (not a receptor) | — | — | — | draws views; passes signals; enforces §6.11 | shows the install screen |

**One round trip.** A person opens the task board.

1. The host loads the `VIEW` from the scope and checks `NEEDS` against what it has.
2. For `EACH /TASK …`, it sends `ASK ( PATTERN …, LIVE )`. The scope answers with matches.
3. For each card, it sends `ASK /CAN(AT=<task>, …), LIVE`. The scope runs flows and governance and answers with `ACTION`s.
4. The person presses "approve". The host checks the gesture and sends the `OP`.
5. The scope checks the write, stores the signed vote, reduces the run. It is now "done".
6. Both LIVE asks get new answers. The card moves to the "done" column and the button goes away.

---

## 9 · Open questions

1. **Expression language.** This draft keeps a small, inert expression language beside Semtrex for computed values (`EXPR "…"`). Should values be Semtrex and tree functions only?
2. **Host geometry.** `chromeReserve`, `frame` and `edges` (room a host's chrome holds) are left to the host. Should a host-neutral form exist?
3. **Boot screen.** A bundle can replace a host's sign-in screen today. It runs before an agent exists, so no scope, no `/CAN`. Is it part of a bundle or of a host profile?
4. **Host module actions.** Some host actions are not data (open a board, export a transcript). Here they are `CALL`s on a profile. Should each be a profile member with a versioned name, or a language?
5. **Localisation.** Templates have no i18n today. Proposal: `TEXT ( LANG "en" "…", LANG "de" "…" )` wherever a literal stands, and `$locale` as a bound name. Not specified.
6. **Undoing derived writes.** When a run moves back, the writes of the undone move go away. Is that right for writes that other agents built on (a changelog that was commented)?
7. **`ALL_OF` and role changes.** Is "every holder of the role" counted at the proposal time, the vote time, or the time the rule is met?
8. **Expired proposals.** Is `expired` final, or can a proposal be renewed?
9. **Advisory votes.** Should a vote that does not count be offered at all? This draft offers it with `COUNTS ( NO )` and lets the view decide.
10. **Component languages.** What is the tree form of a component itself (code is not allowed in a bundle)? A component may need code, which then lives in a language the host trusts.
11. **Bundle dependency resolution.** Version ranges across bundles, and what happens when two installed bundles define the same `CLASS` differently.
12. **Pagination of `/CAN`** for nodes with many proposals.
