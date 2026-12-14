# Social DNA and Social DNA bundles, in agent-centric semantic trees

<p class="sub"><b>Working draft 3.2.</b> Not final. The notation is not parsed by any tool yet. 14 Dec 2026.</p>

This document specifies **social DNA**: the shapes, roles, flows, policy, themes and views that make a shared space work. Part A describes social DNA as it lives in a perspective. Part B says which parts a **social DNA bundle** carries from one perspective to another, and which stay in the space.

Everything here is a semantic tree or a Semtrex pattern over semantic trees, as in [spec.md](spec.md) and [../API.md](../API.md). A bundle carries no code.

---

## 0 · The parts, and how they work together

```
PERSPECTIVE (a space)
  BUNDLE *         installed social DNA: definitions only          §10
    SHAPE *          what things are                        §2
    ROLE *           named positions, and their meaning     §3
    OPERATION *      named sets of writes an agent runs     §4.1
    FLOW *           how things move, who must agree;       §4.2
                     reads only, names the operations
    VIEW *           how things are shown and used          §9
  ── the space's own parts, outside every bundle ──
  POLICY *         who may write what (versions)            §5   per space
  ROLE_GRANT *     who holds a role, from when to when      §3   live data
  THEME *          how things look                          §8   per space / per agent
  instances        the data itself                               live data
```

Every definition lives in a bundle. A space that makes a shape, role, operation, flow or view by hand writes it into its own **local bundle**: a bundle with the space as author, which every space has and which is never installed from elsewhere. It can be published later like any other bundle (§10.5). The space's own parts (policy, grants, themes, instances, votes among them) never live in a bundle.

The parts have one job each. They meet at the scope:

1. **Shapes** say what a thing is. A view reads things through shapes. A flow moves things of a shape.
2. **Roles** name positions in the space. **Grants** say who holds them, and from when until when.
3. **Operations** are named sets of writes an agent runs and signs. **Flows** say how a thing moves from state to state: what must exist for each move, and which operation writes it. A flow writes nothing.
4. **The policy** says who may make which write. It is held per space, in versions, and the group changes it.
5. **The scope** runs all of them. It judges every write by the policy, and reduces each flow from what was written.
6. **`/CAN`** is the scope's answer to "what can I do here, now?" (§7).
7. **Views** show data (ASK with patterns) and offer the actions `/CAN` gives. A view holds no rule. **Themes** say how views look.
8. **A bundle** carries shapes, roles, operations, flows and views to another space (§10).

```
                                                    ┌ BUNDLE * ─────────────────────┐
                                                    │ SHAPE ROLE OPERATION FLOW VIEW│
                                                    └──────────────┬────────────────┘
     VIEW ──ASK pattern, LIVE──────────────►  SCOPE  ◄─────────────┘
       │                                        │    ◄── POLICY, ROLE_GRANT, instances (the space's own)
       │                                        │        THEME (space / agent) ──► styles views; no bundle
       ├──ASK /CAN(AT=<node>) ─────────────────►│  computes from operations, flows, policy, grants
       │◄── ACTION ( NAME, OP … ) ──────────────┤
       └──EMIT <OP with holes filled> ─────────►│  judges again, writes, signs
```

A host (We, the Coasys app, a Moss tool, an AI agent) is only the thing in between. It passes signals on and draws components. So a view works the same in every host that speaks the five signals.

---

# Part A · Social DNA in a perspective

Part A defines each part as it lives in a perspective. The definitions (shapes §2, role declarations §3.1, operations and flows §4, views §9) always live inside a `BUNDLE` in the perspective: an installed one, or the space's local bundle for what the space makes by hand. Their patterns read `/BUNDLE/SHAPE`, `/BUNDLE/FLOW`, and so on; this part writes them short. The space's own parts (grants §3.2, the policy §5, themes §8, instances) sit beside the bundles.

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

`@ROLE` means: an author who **held** the role at the time of the statement tested (§3.3).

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
| `NAME` | the name in this bundle or perspective |
| `CLASS` | the IRI. Two shapes with the same `CLASS` mean the same thing |
| `PROPERTY` | a value: `TYPE string \| number \| boolean \| time \| address \| tree` |
| `RELATION` | a link to instances of another shape, `ONE` or `MANY`, ordered with `ORDERED` |
| `READ` | the reading rule when several agents wrote a value: `latest`, `mine`, `agreement`, `all` |
| `VALIDATE` | rules a write must pass: `REQUIRED`, `MIN`, `MAX`, `MAX_LENGTH`, `MATCHES <regex>`, `ONE_OF` |
| `RESOLVE_VIA` | the language that holds the value behind an address |
| `HINT` | plain text for people and AI agents |

**The instance pattern.** Every shape is also a pattern. `/TASK(TITLE, ?PR, ?DUE, *COMMENTS)` finds every Task. A scope finds instances by structure and by `CLASS`. It needs no marker on the data. Two versions of a shape find the same data if its structure fits.

**Validation is the scope's.** `VALIDATE` is checked on every EMIT. A view can read it to build a form (§9.9), but the scope is the check.

---

## 3 · Roles

A role is a named position in a space: `admin`, `reviewer`, `steward`, `muted`. The policy (§5) and the flow requirements (§4) name roles. Grants say who holds them.

### 3.1 Declaring a role

```
ROLE
  SLUG  "reviewer"
  NAME  "Reviewer"
  HINT  "Approves finished work. Two reviewers must accept before a task is done."
```

| Child | Meaning |
|---|---|
| `SLUG` | the name the policy and the flows use. Unique in a perspective |
| `NAME` | the name shown to people |
| `HINT` | what holding the role means, in plain words. A group reads it before it grants the role |

`admin` is always declared. A perspective needs no declaration for it.

### 3.2 Grants

A grant is a statement that an agent holds a role:

```
ROLE_GRANT ( ROLE "reviewer", AGENT <did:alice> )            {by:did:carol, at:T1, level:signed}
ROLE_GRANT ( ROLE "reviewer", AGENT <did:alice>,
             REVOKED_AT T9 )                                  the same grant, later
```

- An agent **holds** a role from the time the grant was written until its `REVOKED_AT`. With no `REVOKED_AT`, the agent holds it now.
- A grant is revoked by writing its `REVOKED_AT`. It is **never deleted**. Who held what, and when, is what the judgement of earlier policy versions and of earlier votes reads.
- Writing a `ROLE` or a `ROLE_GRANT` is a governance action (§5.3). The policy says who may do it.
- The agent who created the space holds `admin` while nobody else does. So a new space always has somebody who can change its rules.

### 3.3 Roles in time

Time enters social DNA only through roles. Every test of a role asks: did the agent hold it **at the time of the statement** being judged?

```
held(agent, role, T)  ⇔  some ROLE_GRANT(ROLE=role, AGENT=agent){at<=T}
                          with no REVOKED_AT, or REVOKED_AT > T
```

| Statement judged | `T` is |
|---|---|
| a write, against the policy | the time of the write |
| a policy version, coming into force | the time the version was written (§5.6) |
| a vote, counting toward a consensus rule | the time of the vote (§4.4) |
| a `/CAN` answer | now |

The time of a statement is the time in its provenance. The writer chooses it. Open question 3 (§13) is about that.

---

## 4 · Operations and flows

Two parts work in tandem. An **operation** writes. A **flow** does not write: it says which states an instance moves through, and what must exist for each move. The writes that make a move true come from operations, and the flow names them.

### 4.1 Operations

An operation is a named set of ordinary instance writes. They are the same writes a host makes today (AD4M model create, update, delete; collection add, remove), as `EMIT` trees with holes:

```
OPERATION
  NAME   "approve"
  FOR    /TASK                                   the instance it runs on: $this
  HINT   "Approve finished work."
  PARAM  ( NAME "text", TYPE string )
  GUARD  $this/PR
  WRITES (
    CREATE ( SHAPE "Approval", TASK $this ),
    CREATE ( SHAPE "Changelog", TEXT $param/text, ON $this ) )
```

| Part | Meaning |
|---|---|
| `NAME` | the name in this bundle |
| `FOR` | the instances it runs on. No `FOR`: it runs on the scope |
| `PARAM` | a value the caller gives: `PARAM ( NAME, TYPE, ?REQUIRED )`. Read as `$param/<name>` |
| `GUARD` | a pattern that must match when it runs (§4.3) |
| `WRITES` | the writes: `CREATE`, `UPDATE`, `DELETE`, `ADD`, `REMOVE`, with holes `$this`, `$self`, `$param/…` |

Run it:

```
EMIT ( RUN ( OPERATION "approve", ON <task-1>, PARAMS ( TEXT "…" ) ) )
→ RECEIPT ( WROTE ( *<address> ) )
```

Rules:

- **Who writes.** The agent who runs the operation authors and signs every write, as one batch. There is no other author: no derived statement, no `$run`.
- **All or nothing.** If one write is refused, none land.
- **Judged like any write.** The policy judges each write as if that agent had made it alone (We: [space-policy.md, "Operations and the write check"](https://github.com/coasys/we/blob/dev/docs/architecture/space-policy.md)). An operation can do nothing its caller could not do one write at a time. It is a convenience and a name, not a permission.
- **No governance writes.** `WRITES` MUST NOT touch `POLICY`, `ROLE` or `ROLE_GRANT`. A bundle validator refuses it; the scope refuses it again at run time.
- **Closed list.** `WRITES` may only touch `$this`, its relations, and new instances. A reader can tell what an operation may write before it runs.

A vote is an operation too:

```
OPERATION
  NAME   "vote on approval"
  FOR    /TASK
  PARAM  ( NAME "value", ONE_OF ( accept, reject, abstain ), REQUIRED )
  WRITES (
    DELETE ( %VOTE(ON=$this, MOVE="approve"){by:$self} ),
    CREATE ( SHAPE "Vote", ON $this, MOVE "approve", VALUE $param/value ) )
```

### 4.2 Flows

A flow says how an instance moves. It is a state machine over what operations wrote. It writes nothing.

```
FLOW
  NAME         "Delivery"
  FOR          /TASK
  HINT         "From idea to merged work."
  STATE ( NAME "todo",        INITIAL )
  STATE ( NAME "in progress" )
  STATE ( NAME "review" )
  STATE ( NAME "done",        FINAL )
  TRANSITION ( NAME "start",   FROM "todo",        TO "in progress",
               REQUIRES $this/ASSIGNEE,
               SATISFIED_BY "assign" )
  TRANSITION ( NAME "submit",  FROM "in progress", TO "review",
               REQUIRES $this/PR{by:$this/ASSIGNEE},
               SATISFIED_BY "link PR" )
  TRANSITION ( NAME "approve", FROM "review",      TO "done",
               REQUIRES AT_LEAST 2, OF @REVIEWER, IN $this/VOTE(MOVE="approve"),
               SATISFIED_BY "vote on approval" )
```

| Part | Meaning |
|---|---|
| `STATE` | a state. One is `INITIAL`. `FINAL` states have no way out |
| `TRANSITION` | a move with a `NAME`, `FROM` (a state or `*`) and `TO` |
| `REQUIRES` | the **requirement**: a Semtrex pattern over the scope. The move is taken when it first matches |
| `SATISFIED_BY` | the operation or operations whose writes can make the requirement match: `SATISFIED_BY ( "a", "b" )` |

A flow has no `WRITES`, no `ON_COMPLETE`, no `PROPOSAL` and no run author. `SATISFIED_BY` is what lets a host say: *this is a flow; to complete this step, run operation X.* It is a pointer, not a check: a write that makes the requirement match moves the flow whichever operation made it.

### 4.3 Requirements and guards

A requirement, and an operation's `GUARD`, is a Semtrex pattern run against the scope with these names bound:

| Name | Bound to |
|---|---|
| `$this` | the instance |
| `$self` | the agent who runs the operation (in `GUARD` and `WRITES`) |
| `$param` | the operation's parameters |
| `$scope` | the scope |

```
REQUIRES $this/PR                                         the task has a PR link
REQUIRES $this/COMMENTS/COMMENT{by:@REVIEWER}             a reviewer commented
REQUIRES NONE $scope/%TASK(PARENT=$this, ~STATE="done")    no open subtask
REQUIRES $this/PR{level>=verified}                        the PR link is verified
```

`NONE p` holds when `p` has no match. `ALL ( p, q )` and `ANY ( p, q )` combine them. Provenance clauses (§1.2) say who must have written what: `{by:@REVIEWER}` is an author who held the role at the time of that statement (§3.3).

### 4.4 Consensus rules are requirements over signed votes

A vote is an instance a vote operation wrote, signed by its author (§4.1). A consensus rule is a requirement: a count over those votes. `V` stands for the votes the rule names (`IN $this/VOTE(MOVE="approve")`).

| Form | Meaning | As a pattern count |
|---|---|---|
| `AT_LEAST n, OF who` | n distinct agents of `who` accept | `count( V(VALUE=accept){by:who, distinct:by} ) >= n` |
| `RATIO r, OF who` | a share of `who` accepts | `count(accept by who) >= r × holders(who)` |
| `MAJORITY, OF who` | more of `who` accept than reject | `count(accept by who) > count(reject by who)` |
| `EVERY, OF who` | every holder of `who` accepts | `count(accept by who) = holders(who)` |
| `NO_VETO ( OF who )` | nobody in `who` rejects | `NONE V(VALUE=reject){by:who}` |
| `ALL_OF ( r1, r2 … )` | every rule holds | and |
| `ANY_OF ( r1, r2 … )` | one rule holds | or |

- An agent's last vote counts. Only votes at level `signed` or higher count, unless the rule says `MIN_LEVEL hosted`.
- A vote counts only if its author matched `who` **at the time of the vote** (§3.3). A reviewer whose grant is revoked after voting: the vote still counts. An agent granted the role after voting: a new vote counts.
- `holders(who)`, for `RATIO` and `EVERY`, is taken at the time the rule is tested, at each vote in time order.
- A consensus rule writes nothing. Who writes the *outcome* of a decision (a `DONE_AT`, an adopted text) is not designed yet (§4.7).

### 4.5 The state of a flow, and how it is reduced

The state of a flow on an instance is never stored. Every peer reduces it from the statements it holds. Two peers with the same statements MUST get the same state.

1. Start in the `INITIAL` state, at the time the instance was created.
2. In the current state `S`, take every transition with `FROM S` (or `FROM *`).
3. For each, find the earliest time its `REQUIRES` matches over the statements up to that time.
4. Take the transition that matches earliest. Ties: by target state name, then by transition name.
5. Move to its `TO` state, and repeat from step 2 with times after the move only.
6. Stop when no transition matches. That is the state.

Because the state is computed from what exists, a withdrawn vote or a deleted PR link can move it back. Nothing is undone: the flow wrote nothing.

```
ASK ( PATTERN /FLOW_STATE(INSTANCE=<task-1>, FLOW="Delivery", <s: STATE>, *<t: TRANSITION>), LIVE )
→ MATCHES ( MATCH ( s ( STATE "review" ),
    t ( TRANSITION ( NAME "approve", STATUS open, SATISFIED_BY "vote on approval",
                     COUNT ( ACCEPT 1, REJECT 0, NEED 2 ) ) ) ) )
```

`STATUS` is `open` or `met` (with `MET_AT`). There are no run, proposal or receipt statements: the history of a flow is the reduction over the signed writes, and a view can ask for the times each move was met.

A write is judged by the policy only (§5.4). A flow refuses nothing. A shape or policy that wants to forbid a direct write into a state uses the `needs-agreement` refusal (§5.5).

### 4.6 Worked example: a decision with a veto

```
FLOW
  NAME "Decision"
  FOR  /PROPOSAL_DOC
  STATE ( NAME "draft",    INITIAL )
  STATE ( NAME "open" )
  STATE ( NAME "adopted",  FINAL )
  STATE ( NAME "rejected", FINAL )
  TRANSITION ( NAME "open",   FROM "draft", TO "open",
               REQUIRES $this(TEXT, SUMMARY, OPENED{by:^}),   SATISFIED_BY "open for vote" )
  TRANSITION ( NAME "adopt",  FROM "open",  TO "adopted",
               REQUIRES ALL_OF ( RATIO 0.5, OF @MEMBER ), NO_VETO ( OF @STEWARD ),
                        IN $this/VOTE(MOVE="adopt"),
               SATISFIED_BY "vote on adoption" )
  TRANSITION ( NAME "reject", FROM "open",  TO "rejected",
               REQUIRES ANY_OF ( MAJORITY, OF @MEMBER ), ( AT_LEAST 1, OF @STEWARD ),
                        IN $this/VOTE(MOVE="reject"),
               SATISFIED_BY "vote on rejection" )
```

`{by:^}` means: the author of the instance. A space has 6 members. Erin holds `steward`. Alice opens the document on Monday.

1. By Tuesday, 3 members run "vote on adoption" with `accept`: half of 6. No steward has rejected, so "adopt" is met on Tuesday, at the third vote.
2. Suppose instead Erin votes `reject` on adoption on Monday evening. `NO_VETO` fails, and "adopt" is not met.
3. Erin runs "vote on rejection" with `accept`. `AT_LEAST 1, OF @STEWARD` holds at once. The flow is in "rejected".
4. Suppose Erin's `steward` grant was revoked on Monday at noon, before her vote. Her reject then does not count as a steward's, and "adopt" is met on Tuesday.

Each vote was written by its voter, signed, and judged by the policy as that voter's own write. The flow only reads them.

### 4.7 Flows: still to design

This draft keeps flows to what works today: a flow reads, operations write. Three things are left open on purpose.

- **Who authors a consensus outcome.** When "adopt" is met, something may need to be written: `ADOPTED_AT`, the adopted text, a changelog entry. Options:
  - *derived and recomputable:* each peer computes the outcome from the votes; it is a statement with no single author, `DERIVED_FROM` the votes, and goes away if the votes change (the wd3.1 model);
  - *the last voter signs:* the operation of the vote that meets the rule also writes the outcome, signed by that voter and judged by the policy for that voter;
  - *anyone may write it once met:* an ordinary operation whose `GUARD` is the met requirement.
- **Derived writes in general.** Whether a flow may ever write, and if so who signs, what level the result has, and what happens when the flow moves back.
- **Deadlines.** A vote that closes, a proposal that expires. Options: a role held until a time; a clock statement the reduction reads; leave it to hosts.

No option is chosen here.

---

## 5 · The space policy

The policy says who may make which write in a space. It is held in the space, as versions, and the group changes it. It is not part of a flow and not part of a bundle.

This section is the policy of We's [policy spec](https://github.com/coasys/we/tree/dev/docs/spec/policy) ([format](https://github.com/coasys/we/blob/dev/docs/spec/policy/format.md), [judgement](https://github.com/coasys/we/blob/dev/docs/spec/policy/judgement.md), [ODRL reading](https://github.com/coasys/we/blob/dev/docs/spec/policy/odrl.md)), written as semantic trees. The semantics and the refusal reasons are the same. The decision behind it is We's [a space policy is an allow-list judged at the write](https://github.com/coasys/we/blob/dev/docs/architecture/decisions/2026-10-25-a-space-policy-is-an-allow-list-judged-at-the-write.md). Where the tree form adds or loses something, §5.8 says so.

### 5.1 The policy tree

```
POLICY ( FORMAT 1, ?FROZEN )                                   {by:did:carol, at:T5}
  PERMISSION ( ACTION "*.create",    BY ( MEMBER ),        EXCEPT ( ROLE "muted" ) )
  PERMISSION ( ACTION "*.delete",    BY ( AUTHOR, ROLE "moderator" ) )
  PERMISSION ( ACTION "Task.edit",   BY ( MEMBER ),        WHEN ( CHANGE ( ONLY ( "status" ) ) ) )
  PERMISSION ( ACTION "*.run",       BY ( MEMBER ) )
  PERMISSION ( ACTION "Policy.edit", BY ( ROLE "admin" ) )
  PERMISSION ( ACTION "RoleGrant.create", BY ( ROLE "admin" ) )
  PERMISSION ( ACTION "RoleGrant.edit",   BY ( ROLE "admin" ) )
```

| Child | Meaning |
|---|---|
| `FORMAT` | REQUIRED. `1` in this version |
| `FROZEN` | nobody may change this policy again |
| `PERMISSION` | an action some actors may take, maybe under a condition |
| `ACTION` | REQUIRED. An action or a wildcard (§5.2) |
| `BY` | REQUIRED. A non-empty list of actors (§5.3) |
| `EXCEPT` | actors it does not reach, even where `BY` does. A mute is `EXCEPT ( ROLE "muted" )` |
| `WHEN` | a condition the write must meet (§5.3) |

**Allow only.** Every permission allows. There are no deny rules and no order between permissions. Any one permission that allows a write is enough. A mute or a ban is an `EXCEPT` on the permissions it narrows.

**An ODRL profile.** A `POLICY` is an ODRL 2.2 `odrl:Set` with `odrl:profile pol:`. A `PERMISSION` is an `odrl:permission`: `ACTION` gives `odrl:action` and `odrl:target`, `BY` is `odrl:assignee`, `EXCEPT` is a refinement `pol:actor odrl:isNoneOf`, `WHEN` is a refinement or a constraint. The profile has no prohibitions, duties or obligations. We's [ODRL reading](https://github.com/coasys/we/blob/dev/docs/spec/policy/odrl.md) gives the full mapping. Each tree symbol has the IRI of its ODRL term, so a tree reads as the same RDF (§10.3).

### 5.2 Actions

An action is a kind of write to instances of one shape. Nobody invents action names. They come from the social DNA:

| Source | Actions |
|---|---|
| a shape `T` | `T.create`, `T.edit`, `T.delete`, `T.r.add`, `T.r.remove` (relation `r`) |
| an operation `O` | `O.run`. Each of its writes is judged as well, under its own action |
| governance | `Policy.edit`, `Role.create`, `Role.edit`, `Role.delete`, `RoleGrant.create`, `RoleGrant.edit`, `RoleGrant.delete` |
| the scope | `Bundle.install`, `Bundle.uninstall` |

Every write to a `POLICY` (create, edit or delete) is the one action `Policy.edit`.

**Wildcards.** `*` covers every action. `*.create`, `*.edit`, `*.delete` cover that write to every shape. `*.*.add`, `*.*.remove` cover every relation. `*.run` covers every operation.

**Scope, not precedence.** An action named exactly is governed only by the permissions that name it. Once a policy names `Task.edit`, no wildcard says anything about editing a task. Every permission still only allows.

### 5.3 Actors, conditions and governance actions

| Actor | Reaches |
|---|---|
| `ANYONE` | whoever writes, member or not |
| `MEMBER` | a member of the space |
| `AUTHOR` | the author of the instance written to. For a create, the agent creating it |
| `ROLE "slug"` | an agent who holds the role at the time of the write (§3.3) |

`WHEN` narrows a permission:

| Condition | Holds when |
|---|---|
| `RECORD ( FIELD value, … )` | the instance holds each value **before** an edit or delete and **after** a create or edit. So an edit cannot move an instance out of what the permission covers |
| `CHANGE ( ONLY ( fields ) )` | an edit changes no field outside the list |
| `CHANGE ( NOT ( fields ) )` | an edit changes none of the fields |

Values are compared by equality only: text, number or boolean, the same scalar written either way. A field with no value meets no condition. `CHANGE` is only for an edit.

**Governance actions.** The actions on `Policy`, `Role` and `RoleGrant` are governance actions. **No wildcard reaches them.** Who may change the policy, define roles or grant them is said only by permissions that name those actions exactly. So a rule that opens everything to members cannot hand them the rules. `Bundle.install` and `Bundle.uninstall` are governance actions too (an addition of this draft).

A policy with `FROZEN` refuses `Policy.edit` to everybody. A policy that is not frozen MUST let some actor take `Policy.edit`, or it is not valid.

### 5.4 The judgement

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

### 5.5 Refusals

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
| `unreadable` | the policy versions, roles or grants could not be read. A failed read MUST NOT count as "no policy" |
| `needs-agreement` | the write would set by hand a field that a flow's consensus decides (We's agreement fields). Run the vote operation instead (§4.4) |

A refusal is data. A host writes its own words for it.

### 5.6 The policy in force

A space holds its policy as versions: `POLICY` statements, each a whole policy. Changing the rules writes a new version. Nobody edits a version in place. The **policy in force** is worked out from the versions:

1. Start from the **open policy**: members may take every action, and only `admin` may take the governance actions. A space with no versions is governed by it.
2. Take the versions oldest first, by the time in their provenance, then by address.
3. Read each leniently. A permission that is not well formed is dropped. A version that is not a policy is skipped.
4. A version comes into force only if **the policy in force when it was written** allowed its author `Policy.edit`, judged with the roles its author **held when it was written** (§3.3). A version is never judged by itself, so none can approve itself. A role granted later does not bring back a version written before.
5. The policy in force is the last version that came into force, or the open policy.

A version an admin wrote stays in force after the admin steps down. The group accepted it then.

```
ASK ( PATTERN /POLICY_IN_FORCE(<p: POLICY>), LIVE )      a derived tree, like /CAN
```

### 5.7 Changing the policy

`Policy.edit` is an ordinary permission. Whoever it reaches writes a new version. There is no second amendment mechanism.

A group that wants to decide first runs a flow (for example "Decision", §4.6) on a draft of the new policy. When it is adopted, an agent whom `Policy.edit` reaches writes the version. No operation may write it (§4.1), and a flow writes nothing. The signed votes that met the rule are the record that the group agreed. Whether a met decision may ever stand in for `Policy.edit` is open question 4 (§13) and part of §4.7.

### 5.8 What the tree form adds and loses

| | We's JSON | This tree form |
|---|---|---|
| semantics, refusal reasons, the policy in force | as specified | the same |
| author and time of a version | `createdAt` and the record's creator | the node's provenance. The time is still the writer's choice, so the backdating problem is the same |
| which permission failed | an index into the list | the permission's address. Stays valid when versions are compared |
| signatures | from the backend, if any | each version is signed by its author. A peer can check who wrote it, not only when |
| `O.run` | We judges an operation by its writes only | added as an optional gate: a space can name who may run an operation. The writes are still judged one by one |
| `Bundle.install` | not in We's profile | added, as a governance action |
| conditions | equality only | equality only. A Semtrex pattern in `WHEN` would be richer but would change the semantics. Left as We's open question |
| lenient reading | defined on JSON | the same, on trees |
| interchange | JSON | a 1:1 mapping to the JSON. Nothing is lost either way |

---

## 6 · What a perspective stores, by kind

| Part | Written by | Changes | Example |
|---|---|---|---|
| shapes, operations, flows, views, role declarations | always inside a bundle: an installed one, or the space's local bundle when a member writes one by hand | with a new bundle version, or by edits to the local bundle the policy allows | `BUNDLE/SHAPE "Task"` |
| policy versions | whoever `Policy.edit` reaches | new version per change, never edited | `POLICY ( … )` |
| role grants | whoever `RoleGrant.create` reaches | `REVOKED_AT` written, never deleted | `ROLE_GRANT ( … )` |
| votes and other operation writes | the agent who runs the operation, signed | any time the policy allows; flow state is reduced from them, never stored | a `Vote` |
| themes | a member (space theme) or the agent (own choice) | any time | `THEME ( … )` |
| instances | members | any time the policy allows | a `Task` |

---

## 7 · Capability discovery: what can I do here?

A view needs to know which actions to offer. It must not compute this itself, and it must not rely on one host. So it asks the scope.

### 7.1 The question

`/CAN` is a derived tree. The scope computes it for the agent who asks, for one node, now:

```
ASK ( PATTERN /CAN(AT=<node>, *<a: ACTION>, *<c: CLOSED>),
      ?ENVELOPE ( LIMIT n, OFFSET n ),
      ?LIVE )
```

- `AT` is any node: an instance, a collection (`<channel-7>`: may I post here?), or the scope (may I create a Task? may I change the policy?).
- The answer is for the caller. There is no `AS`. A bot gets its own answer, narrowed by its grant.
- With `LIVE`, the scope sends a new answer when a vote, a role grant, the policy in force or the instance changes.
- `DESCRIBE ( AT <node> )` gives the node's shape, the state of its flows and its `/CAN` in one answer.

### 7.2 The answer

The UI sees **one list** of things it can do. Every entry is an operation: a declared one (§4.1), or the plain write of a shape (`create`, `edit`, `delete`, `add`, `remove`), which is an operation of one write. An entry that moves a flow says which step.

```
CAN
  AT    <node>
  ACTION
    NAME   "vote on approval"
    KIND   operation                                operation | create | edit | delete | add | remove
    LABEL  "approve"
    OP     EMIT ( RUN ( OPERATION "vote on approval", ON <task-1>, PARAMS ( VALUE ?value ) ) )
    PARAMS ( PARAM ( NAME "value", ONE_OF ( accept, reject, abstain ) ) )
    WRITES ( CREATE ( SHAPE "Vote", ON <task-1>, MOVE "approve" ) )   what it will write
    FLOW   ( NAME "Delivery", STATE "review", TRANSITION "approve", TO "done",
             COUNTS ( YES, ACCEPT 1, NEED 2 ) )     the step it moves, and whether my part counts
    CONFIRM                                         the host asks before sending
    BECAUSE ( PERMISSION <address> )
  CLOSED
    NAME   "Task.delete"
    REASON ( KIND not-permitted )
```

| Child | Meaning |
|---|---|
| `OP` | a tree with holes. Filled and sent, it runs the operation |
| `WRITES` | the writes it will make, with holes left open. Each was judged for the caller |
| `FLOW` | if a flow names this operation in `SATISFIED_BY` for a transition out of the current state: the flow, its state, the transition, the target state. `COUNTS` says whether this caller's write can count toward the requirement, and the tally |
| `CLOSED` / `REASON` | why an operation is not open |

`REASON/KIND` is a refusal kind of the policy (§5.5), or `requires` (a `GUARD` does not match, with `MISSING <pattern>`), `level`, `grant`. While the scope cannot read the rules yet, it answers `PENDING` instead of `ACTION` or `CLOSED`. `PENDING` is not a refusal: the answer may change by itself.

A view that wants "this is a flow; to finish this step, do X" groups the list by `FLOW/TRANSITION`. A view that wants plain buttons ignores `FLOW`. There is no second list for flows: a flow has nothing to run of its own.

### 7.3 How the scope computes it

1. **Candidates.** The plain writes of the node's shape, and every operation whose `FOR` matches the node.
2. **Policy.** For each candidate: `O.run` if the policy names it, and each of its `WRITES`, judged by §5.4 under the policy in force, with the caller's roles now. `WHEN` is folded into the `OP`: fields it forbids are left out of the holes. One refused write closes the operation.
3. **Guard.** The operation's `GUARD`, for the caller and the node.
4. **Flow context.** For each flow on the node: its state (§4.5), the open transitions, and their `SATISFIED_BY`. Each named operation gets its `FLOW` child. `COUNTS` tests the requirement's `who` against the caller.
5. **Agent.** The grant of an agent acting for another, and level.

The open ones become `ACTION`, the rest `CLOSED`.

### 7.4 Rules

1. The scope MUST compute `/CAN` with the same judgement it uses for writes. They cannot disagree.
2. An `ACTION`'s `OP`, with its holes filled, MUST be accepted if nothing changed in between. `/CAN` is advice; the write is the check.
3. `CLOSED` is optional. A view that does not ask for it does not get it.
4. `/CAN` is never stored and never synced.
5. A host MAY hide actions. It MUST NOT add actions that `/CAN` did not give.

### 7.5 Worked example

`<task-1>` is in "review" in "Delivery" (§4.2). Carol voted accept on approval. The policy is §5.1. Alice holds `reviewer`. Dan is a member. Erin is a member and holds `muted`.

Alice asks:

```
ASK ( PATTERN /CAN(AT=<task-1>, *<a: ACTION>, *<c: CLOSED>) )
→ CAN ( AT <task-1>,
    ACTION ( NAME "vote on approval", KIND operation, LABEL "approve",
             OP EMIT ( RUN ( OPERATION "vote on approval", ON <task-1>, PARAMS ( VALUE ?value ) ) ),
             FLOW ( NAME "Delivery", STATE "review", TRANSITION "approve", TO "done",
                    COUNTS ( YES, ACCEPT 1, NEED 2 ) ) ),
    ACTION ( NAME "Task.edit", KIND edit,
             OP EMIT ( UPDATE ( INSTANCE <task-1>, SET ( STATUS ?status ) ) ) ),
    ACTION ( NAME "Comment.create", KIND create,
             OP EMIT ( CREATE ( SHAPE "Comment", TEXT ?text, ON <task-1> ) ) ),
    CLOSED ( NAME "Task.delete", REASON ( KIND not-permitted ) ) )
```

`SET` has only a `STATUS` hole: `CHANGE ( ONLY ( "status" ) )` forbids the rest.

Dan asks. Dan may run "vote on approval": `*.run` and `Vote.create` reach members. But his vote does not count toward `AT_LEAST 2, OF @REVIEWER`. So the action is open with `FLOW ( …, COUNTS ( NO, REASON ( KIND requires, MISSING @REVIEWER ) ) )`. A view can show "your vote is advisory" or hide the button.

Erin asks: `Comment.create` is `CLOSED ( REASON ( KIND not-permitted ) )`. The `EXCEPT ( ROLE "muted" )` takes her out of the only permission that covers it.

Bob, a reviewer, runs "vote on approval" with `accept`. The requirement matches. The flow is in "done". Every `LIVE` `/CAN` on `<task-1>` gets a new answer: the vote operation has no `FLOW` child any more.

---

## 8 · Themes

A theme says how views look: colours, type, spacing, motion, brand.

```
THEME ( NAME "Coasys dark", FAMILY dark,
        TOKEN ( COLOR_ACCENT "#5b7fd6" ), BRAND ( LOGO <address> ) )
```

- A theme is chosen **per space** (a member sets the space's theme, if the policy allows `Theme.edit`) or **per agent** (an agent's own choice, held in the agent's home scope). The agent's choice wins on the agent's screen.
- A view never sets a theme. It may name one it was designed for (`THEME_REF`, §9.10).
- A theme is published to a language on its own and fetched by address. It is not part of a bundle (§10.1).
- The token vocabulary is the core catalog's. A theme sets values for names; it adds no names.

---

## 9 · Views and templates

A view is a tree that says what to draw, which data fills it, and which actions it offers. The host draws it with its components. This section covers every part of a template.

### 9.1 The view tree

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
| `NEEDS` | components, profiles and functions it uses (§9.7) |
| `BODY` | the node tree |

### 9.2 Levels and slots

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

### 9.3 Nodes

A node of the body is a tree:

```
Card ( KEY $task/ID, PROP ( TONE "muted" ), PROP ( GAP 2 ),
       SLOT_FILL ( NAME "header", Text ( VALUE <TITLE> ) ),
       Text ( VALUE "Due " ), Text ( VALUE <DUE> ) )
```

- The symbol is the component (`Card`, `Text`, `Button`).
- `PROP ( NAME value )` sets a prop. A value is a literal, a hole `<X>` (from the current match), an expression (§9.5) or a `DO` (§9.6).
- `SLOT_FILL` puts content in a named slot of the component.
- `KEY` names the node among its siblings. `ID` names it in the tree.
- `DEF ( NAME "taskCard", … )` at the root, and `REF "taskCard"` where it is used: a shape used more than once.

### 9.4 Data binding: ASK and LIVE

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

### 9.5 Expressions and conditions

An expression computes a value for a prop. It is total and inert: it cannot write, call an action, or loop forever.

```
PROP ( LABEL EXPR "task.title + ' (' + count(task.comments) + ')'" )
IF ( TEST <pattern or EXPR>, THEN ( … ), ELSE ( … ) )
```

- `IF ( TEST /CAN(AT=$task, ACTION(NAME="Task.edit")) … )`: a test can be a pattern. It holds if the pattern has a match. This is how a view says "only if I may edit".
- Names: `$self` (the agent viewing), `$scope` (the space on screen), the `AS` names, `$local` (§9.9), and in a handler `$event` and `$result`.
- Functions: the core library (text, numbers, time, lists) every host has. Other functions are a `NEEDS FUNCTION` (§9.7).
- A failing expression gives no value. The node draws its fallback.

### 9.6 Actions: DO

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
| `CALL ( PROFILE …, NAME …, ARGS … )` | call a host action from a profile: navigate, open a panel, set the theme (§9.7) |
| `SET_LOCAL`, `TOGGLE_LOCAL`, `TOGGLE_IN`, `TOUCH`, `RESET_LOCAL`, `CALL_LOCAL` | change local state (§9.9) |
| `IF ( TEST, THEN, ELSE )` | choose a step when the event fires |

Where actions come from:

```
EACH ( PATTERN /CAN(AT=$task, *<a: ACTION(FLOW)>), AS a,
       Button ( LABEL <a/LABEL>, ON ( EVENT click, DO ( SEND <a/OP> ) ) ) )
```

- Create, edit and delete of a record, operations, and the operations that move a flow (votes among them) all come as `ACTION`s of `/CAN`. A view picks the ones it wants and decides how to show them.
- A view MAY build an EMIT itself, but the scope checks it like any other. The view then loses the reasons and the live update. A validator SHOULD warn.

### 9.7 Components, catalogs and profiles

A view names what it uses. The bundle's `NEEDS` (§10.4) lists it with addresses.

| Kind | Example | How it is named |
|---|---|---|
| core component | `Column`, `Row`, `Grid`, `Card`, `Button`, `Text`, `Input`, `Select`, `Icon` | by name. Every host has the core catalog. No address needed |
| extension component | `Columns` (a kanban), `Calendar` | `COMPONENT ( NAME, ADDRESS <component language>:<cid>, ?FALLBACK "Column" )` |
| part of a module | `Board.lane` with inputs | `PART ( COMPONENT "Board", NAME "lane", INPUT ( … ) )` |
| host profile | `navigation`, `view-state`, `layout`, `presence`, `identity`, `space-settings`, `appearance` | `PROFILE ( NAME, VERSION )`. Members are read in expressions and called with `CALL` |
| host function | `calendarMonth` | `FUNCTION ( NAME, CATALOG <address> )` |

A component is published to a **component language**. Its address is how a host that lacks it gets it. A host that has a component of that name built in may use its own.

### 9.8 Routes, surfaces and panels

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

### 9.9 Local state and forms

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

### 9.10 Style and motion

```
Card ( THEME ( TONE calm ), STYLE ( BORDER_RADIUS 12 ), … )
ANIMATE ( TEST $local/open, ENTER reveal, EXIT fade, … )
```

- `THEME` on a node scopes theme parameters to its subtree. The vocabulary is the core catalog's. Which theme fills them is not the view's choice (§8).
- A view can name a theme it was designed for (`THEME_REF <address>`). It is a suggestion, never a setting.
- `STYLE` is an escape hatch. A host MAY ignore it.

### 9.11 Safety

A view must be safe to install from a stranger. These rules hold in every host:

1. **Grants.** A view can reach only the profiles and components it was granted at install. What it was not granted is **absent**: a read gives no value, a call does nothing. No error tells it that something exists.
2. **Gestures.** A `SEND` or a `CALL` that writes or leaves the device runs only when a person acted (a press, a key, typing). Continuations (`THEN`, `ELSE`) count as part of that act. Changes to what is on screen (navigate, open a panel) are exempt. Local state is exempt.
3. **Confirmation.** An `ACTION` with `CONFIRM` is confirmed by a dialog the host draws, not the view.
4. **Protected pieces.** The credential field and the way back to the host's own views cannot be drawn, covered or read by a view.
5. **Elements and URLs.** The renderer allows only known elements and safe URL schemes.
6. **Expressions are inert** (§9.5).
7. **Scope pinning.** An `OP` acts on the scope on screen. A view cannot send it to another scope unless it was granted that.

The scope keeps its own checks. A view that breaks out of the host still cannot do more than `/CAN` allows.

### 9.12 Degradation and forks

- A component the host does not know draws its `FALLBACK`, or a missing marker. The rest of the view still draws.
- A `FORMAT` the reader does not know: it refuses the view and says so.
- A node copied from another view or module keeps `DERIVED_FROM <address>` in its provenance. Forks are views with their own author.

---
---

# Part B · What a bundle exchanges

## 10 · The bundle

A bundle carries social DNA from one space to another. It carries **definitions**: what things are, how they move, which positions they need, and how they are shown. It does not carry what a group decided or did in its space.

### 10.1 In the bundle, and not

| Part | In a bundle | Why |
|---|---|---|
| shapes | yes | they say what the data is. Two spaces with the same shape read the same data |
| operations | yes | they are the named writes a space offers. An agent runs them; the policy judges each write |
| flows | yes | they say how the data moves and which operations move it. They write nothing |
| views | yes | they are how the data is shown and used |
| roles (declared: slug, name, meaning) | yes, the ones its flows and views need | a flow says `OF @REVIEWER`. The space must know what a reviewer is, to decide who gets the role |
| the space policy | no | it is the group's, per space, in versions, judged by who wrote it when. A bundle author cannot sign for a group. A bundle that changed it at install would bypass `Policy.edit` |
| role grants | no | who holds a role is a decision of each space |
| votes and every other operation write | no | they are the live data of one space |
| themes | no | a theme is chosen per space or per agent. Many bundles share one theme. A view may name one (`THEME_REF`) |
| instances | no, except `SEED` | the data of a space. `SEED` is starter content, written by whoever creates the space |

So the line between bundle and space is the line between definition and the rest. Everything Part A defines (shapes, roles, operations, flows, views) lives in a bundle inside the perspective; a space's hand-made definitions live in its local bundle (§0). Policy, grants, themes and instances sit next to the bundles, never in one.

### 10.2 The tree

```
BUNDLE {PROVENANCE ( AUTHOR <did>, TIME …, COVERS tree, COVERED <cid>, PROOF ( … ) )}
  HEADER ( NAME "Tasks", VERSION "1.2.0", ?SUPERSEDES <address>, ?DESCRIPTION, ?ICON, ?LICENSE )
  SYMBOLS ( *SYMBOL ( NAME, IRI ) )
  *SHAPE  *ROLE  *OPERATION  *FLOW  *VIEW
  *SEED ( ON create-space, <EMIT trees> )
  ?NEEDS
```

| Part | Pattern |
|---|---|
| bundle | `/BUNDLE(HEADER, SYMBOLS, *SHAPE, *ROLE, *OPERATION, *FLOW, *VIEW, *SEED, ?NEEDS)` |
| a view of a level | `/BUNDLE/VIEW(ROLE=view, <n: NAME>)` |
| every role a flow names | `/BUNDLE/FLOW/%<r: @*>` |
| every component a view uses | `/BUNDLE/VIEW/%<c: COMPONENT_REF>` |

A bundle validator refuses a bundle that has a `POLICY`, `ROLE_GRANT` or `THEME` child, a flow that names a role the bundle does not declare (except `admin` and `MEMBER`), a flow with `WRITES`, a `SATISFIED_BY` that names no operation of the bundle or its `NEEDS`, or an operation whose `WRITES` touch `POLICY`, `ROLE` or `ROLE_GRANT`.

### 10.3 Symbols and names

- Each symbol has an IRI. The bundle reads as RDF: the base node is the subject, the symbol the predicate, the subtree the object.
- Names inside the bundle (`"Task"`, `"Delivery"`, `"reviewer"`) are relative to the bundle's address. `<bundle address>#Task` names the shape from outside.
- **Role slugs are the exception.** The policy names roles by slug, per space. Two bundles that declare `reviewer` declare the same role in a space. If their `HINT`s differ, the install screen shows both.

### 10.4 Needs: languages, components, profiles, bundles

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

### 10.5 Address and version

- A bundle is an expression in a **bundle language**. Its address is `<bundle language>:<cid of the canonical encoding of the tree>`. One address is exactly one version.
- Publish: `RESOLVE ( PUT ( LANGUAGE <bundle language>, VALUE <BUNDLE> ) )`. Fetch: `RESOLVE ( GET <address> )`.
- **Text file.** A bundle travels as a UTF-8 file in the tree notation, ending in `.sdna`. JSON is an import and export form. The CID is over the canonical encoding, not the text.
- **Version** is semver over meaning. Patch: views, hints. Minor: added parts (an optional property, a state, a transition, a role, a view). Major: removed or stricter parts (a required property, a removed state, a stricter consensus rule).
- **`SUPERSEDES`** points to the previous version. Two versions that supersede the same one are a fork. A scope shows both.
- Instances carry no bundle version. Data written under 1.1 is found by 1.2 if its structure fits.

### 10.6 Signature and levels

The root's provenance covers the whole tree (`COVERS tree`). One signature proves every part.

| Level | When | The scope |
|---|---|---|
| `verified` | the signature checks and the author resolves through the agent language | installs it if the policy allows `Bundle.install` |
| `signed` | the signature checks | the same, and the install screen says the author is not verified |
| `hosted` | it came from a store that is not agent-centric, with `VIA <store>` | the same, and the install screen says "from `<store>`, not signed by its author" |
| `unsigned` | none | refused by default |

Parts added later (a view a group adds) are statements of their own authors.

### 10.7 Install and upgrade

```
EMIT ( INSTALL ( BUNDLE <address>, ?DISPLAY ours|theirs ) )
→ RECEIPT ( ID <installation>, ROLES_NEW ( *SLUG ), ROLES_UNHELD ( *SLUG ) )
| REFUSAL ( KIND not-permitted, ACTION "Bundle.install" )
| REFUSAL ( KIND not-supported, WHAT "NEEDS/LANGUAGE" )
| REFUSAL ( KIND invalid,       WHAT "BUNDLE/OPERATION/WRITES" )

EMIT ( INSTALL ( BUNDLE <new>, REPLACES <old> ) )          upgrade
EMIT ( UNINSTALL ( BUNDLE <address> ) )

DESCRIBE → DESCRIPTION ( SOCIAL_DNA ( *INSTALLED ( BUNDLE, VERSION, BY, AT ) ), CAPABILITY "CAN", … )
```

- Install writes the shapes, roles, operations, flows and views into the scope's social DNA, each with the bundle as its source.
- Install writes **no** policy version and **no** grant. A new space is governed by the open policy (§5.6) until the group writes one. A space that has a policy keeps it.
- `ROLES_NEW` lists the roles the space did not have. `ROLES_UNHELD` lists roles that nobody holds. A flow that needs `@REVIEWER` cannot move until somebody holds it. A host shows this after install, with the way to grant roles.
- An action of a new shape or operation is covered by the wildcards of the policy in force, until the group names it. So a new bundle is as open as the policy already is, and no more.
- On upgrade, the person is asked only about what is new: new needs, new capability groups, new roles.
- Uninstall removes the social DNA. It does not remove instances, votes, grants or policy versions.

**Suggested policy.** A bundle author who wants to say how the bundle is meant to be governed writes it in the `HINT` of the roles, operations and flows. A suggested policy tree that the group can adopt is open question 5 (§13).

### 10.8 Views as statements, and editing them

An installed view is a statement in the scope, like any instance. A group can edit it:

```
EMIT ( UPDATE ( INSTANCE <view>, SET ( BODY … ), IF_VERSION <v> ) )
```

`IF_VERSION` makes the write fail with `REFUSAL ( KIND already-exists, WHAT "UPDATE/IF_VERSION" )` if somebody else saved first. Editing a view is the action `View.edit`, judged like any other.

---

## 11 · By receptor

| Receptor | Shapes | Roles | Operations and flows | Policy | Views | Bundle |
|---|---|---|---|---|---|---|
| **AGENT** | — | holds grants; gives grants to bots | runs operations and signs their writes, votes among them | writes versions, if `Policy.edit` reaches it | is `$self`; grants capabilities at install | signs as author; installs |
| **PERSPECTIVE** (scope) | checks writes; answers ASK | stores grants; answers `held` as of a time | judges each operation write; reduces flow state from what exists | works out the policy in force; judges every write; computes `/CAN` | stores views as statements | installs; answers DESCRIBE |
| **LANGUAGE** | resolves `RESOLVE_VIA` values | — | — | — | holds components and themes | holds bundles |
| **HOST** (not a receptor) | — | shows who holds what | — | shows refusals in its own words | draws views; passes signals; enforces §9.11 | shows the install screen |

**One round trip.** A person opens the task board.

1. The host loads the `VIEW` from the scope and checks `NEEDS` against what it has.
2. For `EACH /TASK …`, it sends `ASK ( PATTERN …, LIVE )`. The scope answers with matches.
3. For each card, it sends `ASK /CAN(AT=<task>, …), LIVE`. The scope judges operations by the policy in force, adds flow context, and answers with `ACTION`s.
4. The person presses "approve" (the operation "vote on approval", shown as the step of "Delivery"). The host checks the gesture and sends the `OP`.
5. The scope judges the write and stores the signed vote. The requirement of "approve" now matches, so the flow reduces to "done". Nothing else is written.
6. Both LIVE asks get new answers. The card moves to the "done" column and the button goes away.

---

## 12 · Changes this needs in AD4M and We

Each item names what is there today (AD4M `dev` at `c1a4cbacd`, We `origin/dev`) and what has to change to match this draft.

### 12.1 AD4M

1. **No space policy in the executor.** `rust-executor/src/perspectives/` has no policy, no permission and no write judgement. Every link a member can sign is accepted. *Change:* add the policy of §5 to the perspective: `Policy`, `Role`, `RoleGrant` as SHACL classes; `policy_in_force` as of a time; `judge` on every write path (`add_links`, `link_mutations`, class instance writes). Run We's policy conformance vectors against it. A failed read refuses with `unreadable`.
2. **`flow_actions` does not check who may act.** `rust-executor/src/mcp/tools/flows.rs:399` returns `available_transitions(&flow, &instance.current_state)`: every transition out of the current state, for every caller. It checks no role, no guard and no policy. *Change:* replace it with `/CAN` (§7): one list of operations per caller, each with the policy judgement of its writes, its `GUARD`, and its flow context (the step it moves, `COUNTS` for votes), with reasons.
3. **Consensus is a threshold only.** `ConsensusRule { n, fromRole }` in `rust-executor/src/perspectives/shacl_parser.rs:332` counts distinct accepting DIDs. *Change:* add `RATIO`, `MAJORITY`, `EVERY`, `NO_VETO`, `ALL_OF`, `ANY_OF` (§4.4). Count rejects as well as accepts.
4. **Roles in time: already close.** `rust-executor/src/perspectives/flow_instance/roles/mod.rs` and `roles/window.rs` judge a vote's `fromRole` as of the vote's own timestamp, and revoke by a signed tombstone, never by deletion. This is §3.3. *Change:* use one grant record for flows and the policy. AD4M's role is any class a `ModelQuery` matches, revoked by a `ROLE_GRANT_REVOKED_PREDICATE` link (`flow_instance/atom.rs`). We's is a `RoleGrant` with `revokedAt`. Pick one; this draft uses `ROLE_GRANT` with `REVOKED_AT`.
5. **Transition actions are stored, not run, and move to operations.** `FlowTransition.actions: Vec<AD4MAction>` (`shacl_parser.rs:466`) is written to `ad4m://transitionActions` and read back (`shacl_parser.rs:795`, `:1509`; `core/src/shacl/SHACLFlow.ts:846`), but no code path on `dev` runs them: the flow-instance tests all use `"actions": []`. So nothing depends on a flow writing. *Change:* move each transition's actions into a named `OPERATION` (§4.1), run by the caller as one signed batch and judged write by write; replace `actions` on the transition with `requires` (a pattern, today the consensus rule or a guard) and `satisfiedBy` (operation names). Add no `ON_COMPLETE`. Keep reading `transitionActions` for old flows, as an operation named after the transition.
6. **Operations have no declared form beyond shapes.** Shapes carry `constructor_actions` and `destructor_actions` (`shacl_parser.rs:40,44`). *Change:* add `OPERATION` as its own SHACL part (name, `for` class, params, guard, actions), with an `operation_run` that judges each write. Keep constructors as the `create` of a shape. `flow_actions` (item 2) becomes `/CAN`: one list of operations with flow context.
7. **No bundle.** There is no bundle tree, no bundle language and no `INSTALL` in the executor. SDNA is added per class (`add_flow`, `add_model`). *Change:* add `INSTALL`/`UNINSTALL` of a bundle (§10.7), judged as `Bundle.install`, with the validator of §10.2.

### 12.2 We

1. **Flows reference operations via `SATISFIED_BY`.** Declared operations are already their own part of a manifest (`packages/entities/CONVENTIONS.md`, "Declaring an operation"; `CORE_MANIFEST.operations`), registered per bundle (`packages/app-shell/src/shared/bundles/bundleOperations.ts`; `bundlePieces.ts:47`), and judged write by write (space-policy.md, "Operations and the write check"). That is §4.1, unchanged. Workflows are separate (`docs/spec/workflows/`). *Change:* a workflow transition names the operations that satisfy it (`satisfiedBy`) and states its requirement as a pattern over what they write. Workflows write nothing themselves. The host's action list shows operations with the workflow step they move.
2. **Themes travel in bundles.** `BundlePieces.themes` (`packages/app-shell/src/shared/bundles/bundlePieces.ts:40`), and the boot snapshot keeps installed themes per bundle (`bundles/bootSnapshot.ts:42`). *Change:* publish themes on their own. A bundle's views keep `themeId` as a suggestion (`docs/spec/template/README.md`, already "never a setting").
3. **`can()` is judged in the host.** `packages/app-shell/src/shared/sources/can.ts` calls `canFrom` in `shared/spacePolicy.ts`. The write check is registered by the host (`createPolicyCheck`, `registerEntityWriteCheck`), not judged by the backend. The decision record says "Revisit when a backend can judge writes itself". *Change:* once AD4M item 1 lands, the AD4M backend judges, and `can()`/`why()` read `/CAN` from the scope. Keep the host's evaluator for draft policies passed in by a template.
4. **Agreement is beside the policy.** The `needs-agreement` rule and `AGREEMENT_FIELDS` (`docs/architecture/space-policy.md`, "A task's agreement") guard a task's state with fields on `TaskState` (`approvals`, `approverKind`). *Change:* express agreement as a flow whose requirement is a consensus rule over signed votes (§4.4), satisfied by a vote operation. `needs-agreement` stays as the refusal for a direct write of those fields. Who writes the outcome is §4.7.
5. **No operation action in the policy.** We's actions are per record type (`T.create`, `T.edit`, …), and an operation is judged only by its writes. *Change:* optionally add `O.run` and `*.run` (§5.2) to the profile and the vectors, so a space can narrow who runs an operation. Flows need no action: they write nothing.
6. **No `Bundle.install` action.** Installing a bundle is not judged by the policy. *Change:* add it as a governance action.
7. **Bundles declare no roles.** A bundle cannot say which roles its workflows need, and install does not report unheld roles. *Change:* add `roles` (slug, name, hint) to the bundle manifest and the install report of §10.7.

---

## 13 · Open questions

1. **Flows: still to design** (§4.7). Who authors a consensus outcome, whether a flow may ever write, and deadlines. Options listed there; none chosen.
2. **`EVERY` and `RATIO` with changing holders.** The count of holders is taken at the time the rule is tested. A grant revoked between two votes changes the threshold. Is that wanted, or should the count be taken at the first vote?
3. **Judging at the statement's own moment.** Grants, votes and policy versions are judged by the time in their provenance. The writer chooses it, so a demoted agent can backdate. We's policy spec has the same open question. Causal position (what the writer had seen) fixes it, and needs the statement to name it.
4. **Policy changes through a flow.** A flow writes nothing, and no operation may touch `Policy`. A group that adopts a new policy by a "Decision" flow still needs one agent with `Policy.edit` to write it. Should a met decision be allowed to stand in for `Policy.edit` when the policy names that flow?
5. **Suggested policy in a bundle.** A bundle cannot carry policy. Should it carry a `SUGGESTED_POLICY` that the install screen offers and the group adopts with `Policy.edit`?
6. **Role slug collisions.** Two bundles that declare `reviewer` with different meanings share one role. Namespaced slugs, or a mapping at install?
7. **Operations named by several flows.** One operation can satisfy steps in two flows on the same instance. `/CAN` then gives it two `FLOW` children. Is that enough for a view, or should an entry be per step?
8. **Advisory votes.** Should a vote that does not count be offered at all? This draft offers it with `COUNTS ( NO )` and lets the view decide.
9. **Richer conditions.** `WHEN` holds equality only, as in We. A Semtrex pattern would serve queries, guards and policy with one grammar, and changes the judgement.
10. **Expression language.** A small inert expression language sits beside Semtrex for computed values (`EXPR "…"`). Should values be Semtrex and tree functions only?
11. **Host geometry.** `chromeReserve`, `frame` and `edges` are left to the host. Should a host-neutral form exist?
12. **Boot screen.** A bundle can replace a host's sign-in screen today. It runs before an agent exists, so no scope and no `/CAN`. Is it part of a bundle or of a host profile?
13. **Host module actions.** Some host actions are not data (open a board, export a transcript). Here they are `CALL`s on a profile. Should each be a profile member with a versioned name, or a language?
14. **Localisation.** Proposal: `TEXT ( LANG "en" "…", LANG "de" "…" )` wherever a literal stands, and `$locale`. Not specified.
15. **Component languages.** What is the tree form of a component itself? A component may need code, which then lives in a language the host trusts.
16. **Bundle dependencies.** Version ranges across bundles, and two installed bundles that define the same `CLASS` differently.
17. **Pagination of `/CAN`** for nodes with many operations.
