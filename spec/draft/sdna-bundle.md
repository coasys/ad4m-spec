# SDNA bundles in semantic trees, and how a template asks what it can do

**Status: proposal, 14 Dec 2026.** Data, for Nico and James. It comes from the call "Semantic Trees and SDNA bundle/templates" (Nico and James, 14 Dec 2026). It builds on working draft 2 ([spec.md](spec.md)) and on [../API.md](../API.md). It upgrades the 10 Dec note "Social DNA as Semantic Trees v0.1" with the agent-centric additions of draft 2. None of the new trees in this file are built. Each section has a status tag.

Notation: as in API.md. `/X(A, B)` is a pattern, `?X` is optional, `*X` repeats, `→` is the answer. Symbols that this file adds are in **bold** the first time.

---

## 0 · In one page

**A bundle is one tree.** It holds the social DNA of an app or a part of an app: shapes, flows, views, governance, and the things it needs from outside (languages, components). Nico in the call: "Views depend on … models and flows … together it's a package." The bundle is that package.

```
BUNDLE = ( HEADER, SYMBOL_TABLE, *SHAPE, *FLOW, *VIEW, ?GOVERNANCE, ?NEEDS )   + PROVENANCE, signed
```

**A bundle is exchanged as a text file in the tree notation.** JSON is an import and export format, not the spec (decision in the call).

**A template never decides alone what a user may do.** It asks the scope. The scope answers with a tree: the actions open to *this agent*, on *this node*, *now*, and the reason for each action that is closed. Flows and governance make that answer. The template only chooses which actions to show and how.

```
ASK ( PATTERN /CAN(AT="<task-1>", *<a: ACTION>), LIVE )
→ CAN ( AT <task-1>, AS <did:alice>, STATE "review",
        ACTION ( NAME "approve", KIND accept, … ),
        ACTION ( NAME "edit-title", KIND update, … ),
        CLOSED ( NAME "delete", REASON ( KIND not-allowed, RULE … ) ) )
```

This is the part Nico called "the most important thing" at the end of the call. Section 4 is about it.

### Where this file answers each call-out

| Call-out in the call | Answered in |
|---|---|
| **C1** Nico, 13:35: "upgrade the social DNA ascentries document with … everything we discussed over the weekend … as a suggestion for … interoperable Social DNA bundle formats" | the whole file; the format: §2 and §3 |
| **C2** Nico, 13:43: "that's what we just discussed is … also missing in in your documents … a way of how to express it" (what a user can do here: flows and governance) | §4, with real trees in §4.4 |
| **C3** Nico, 13:30: the 10 Dec draft "does not yet include the agent-centric addition to semantic trees … which I think sh is needed" | §3.6 provenance and signing; §4.3 levels in the answer |
| **C4** James, 12:26: "maybe worth uh having data just look at [the view infrastructure] and see if there's anything missing" | §5.2, the gaps for views |
| **C5** Nico, 13:47: "you will get … one or two documents … from Dada" | this file, and the PR it is in |
| Nico, 13:39: "What can this user do here right now, which is a combination of governance and flows?" | §4.1 to §4.4 |
| Nico, 13:40: "If you do it in the host, then you're binding the templates to the host" | §4.5 |
| James, 13:41: "there's like a Can uh function" | §4.6 and §5.2 |
| Nico, 13:33: the view assumes components ("here it says card") and sharing your own component "would be a language" | §2.4 and §2.6 |
| James, 13:35: "policy rules, packages … referencing modules … these engines … as a dependency" | §2.5 and §2.6 |
| Nico, 13:23: limit and pagination must be in the spanning layer | §4.3 (the envelope applies to `/CAN`) |
| Nico, 13:27: a non-agent-centric host and the level `hosted` | §3.6, §4.3 |

---

## 1 · Terms

These are James's terms from the call. Nico agreed to them (12:23–12:25).

| Term | What it is | Who changes it |
|---|---|---|
| **app chrome** | the frame around every space: the list of spaces, the account | the app (We cartridge, Coasys app) |
| **space template** | the layout of one space, with **slots** where views go | per space |
| **view** | what fills one slot: a list of posts, a board of tasks | per space, swapped by its members |
| **fragment** | a small piece of a view, often for one shape: a task card | anywhere; fragments nest |
| **bundle** | the tree in this file: shapes, flows, views, governance, needs | published by an author, installed into a scope |
| **runtime** | the thing that holds the scope and runs the social DNA: the AD4M executor, the reference scope, Moss later | not the template's business |
| **host** | the app that runs a template: We, the Coasys app | |

A bundle can carry views and fragments. A space template and the app chrome are host matters today. §6 asks whether they belong in a bundle.

---

## 2 · What a bundle is

<span class="tag de">DESIGN</span>

### 2.1 The tree

```
BUNDLE
  HEADER
    NAME        "Tasks"
    VERSION     "1.2.0"
    ?SUPERSEDES <address of 1.1.0>
    ?DESCRIPTION "…"
    ?LICENSE    "…"
  SYMBOL_TABLE ( *SYMBOL ( NAME, IRI ) )
  *SHAPE       ( … )                    what instances look like        §2.2
  *FLOW        ( … )                    how instances move              §2.3
  *VIEW        ( … )                    how instances are shown          §2.4
  ?GOVERNANCE  ( … )                    who may do what                  §2.5
  ?NEEDS       ( … )                    languages, components, bundles   §2.6
```

The whole tree is one statement with provenance. It is signed by its author (§3.6).

Each part has a Semtrex pattern. A scope checks an incoming bundle against them. A reader uses them to find a part:

| Part | Pattern |
|---|---|
| the bundle | `/BUNDLE(HEADER, SYMBOL_TABLE, *SHAPE, *FLOW, *VIEW, ?GOVERNANCE, ?NEEDS)` |
| the header | `/BUNDLE/HEADER(NAME, VERSION, ?SUPERSEDES, ?DESCRIPTION, ?LICENSE)` |
| a symbol | `/BUNDLE/SYMBOL_TABLE/SYMBOL(NAME, IRI)` |
| a shape | `/BUNDLE/SHAPE(NAME, ?CLASS, *PROPERTY, *RELATION, ?INTERPRETATION_HINT)` |
| a flow | `/BUNDLE/FLOW(NAME, *INPUT_TYPES, +STATE, *TRANSITION)` |
| a view | `/BUNDLE/VIEW(NAME, ?FOR, ?SLOT, BODY)` |
| governance | `/BUNDLE/GOVERNANCE(*ROLE, *PERMISSION, ?AMEND)` |
| needs | `/BUNDLE/NEEDS(*LANGUAGE, *COMPONENT, *BUNDLE)` |
| all shapes a view uses | `/BUNDLE/VIEW/%<s: EACH>` (walk, capture every `EACH`) |

The **symbol table** is the bridge to the graph. Each symbol has an IRI (draft §3.7). So the same bundle reads as a tree and maps to RDF: the base node is the subject, the symbol is the predicate, the subtree is the object (Nico, 12:55). Two bundles that use the same IRI for a symbol mean the same thing. Two that use different IRIs can still match by structure. That is semantic alternation, and the bundle allows both.

### 2.2 Shapes

As draft §5.1 and API.md §3.7. Nothing new. One rule for bundles:

- **No flags.** A shape says what an instance *is* by its structure and its `CLASS` IRI. A bundle MUST NOT need a marker link (a `we://flag`) to find its instances. An index that a runtime builds for speed is its own business, not part of the bundle. (Call, 12:38–12:47; the coexistence of structure and symbol is §2.1.)

```
SHAPE
  NAME  "Task"
  CLASS <https://coasys.org/sdna/task#Task>
  PROPERTY ( NAME "title",  TYPE string, REQUIRED, READ latest, WRITABLE_BY "{by:@MEMBER}" )
  PROPERTY ( NAME "pr",     TYPE address )
  RELATION ( NAME "comments", SHAPE "Comment", MANY )
  INTERPRETATION_HINT "A piece of work the group tracks."
```

### 2.3 Flows

As draft §5.2 and API.md §3.8. A flow is a state machine over instances. Its `REQUIRES` and `FROM_ROLE` are patterns.

```
FLOW
  NAME "Delivery"
  INPUT_TYPES "Task"
  STATE ( NAME "todo",        VALUE 0 )
  STATE ( NAME "in progress", VALUE 0.5 )
  STATE ( NAME "review",      VALUE 0.8, REQUIRES "/TASK(PR)" )
  STATE ( NAME "done",        VALUE 1,
          CONSENSUS_RULE ( N 2, FROM_ROLE "/ROLE_HOLDER(ROLE=\"reviewer\", <who: AGENT>)" ) )
  TRANSITION ( ACTION_NAME "start",   FROM_STATE "todo",        TO_STATE "in progress" )
  TRANSITION ( ACTION_NAME "submit",  FROM_STATE "in progress", TO_STATE "review" )
  TRANSITION ( ACTION_NAME "approve", FROM_STATE "review",      TO_STATE "done" )
```

A flow is "the way to describe dynamics and store them" (Nico, 13:41). A bundle that adds a new dynamic adds a flow. It does not add code.

### 2.4 Views

A view is a tree with patterns in it (draft §5.3). In a bundle it also says three things that draft 2 left out:

```
VIEW
  NAME  "Task board"
  FOR   "Task"                                   the shape it shows
  SLOT  "main"                                   where in a space template it may go
  BODY
    COLUMNS ( BY STATE, FLOW "Delivery" )
      EACH /TASK
        CARD ( TITLE <TITLE>,
               ACTIONS ( FROM /CAN(AT=$this, *<a: ACTION>) ) )
```

1. **`FOR`** names the shape. A host can offer the view wherever an instance of that shape is.
2. **The view's actions come from `/CAN`** (§4), not from rules in the view. The view says *where* actions go and *how* they look. The scope says *which* actions exist.
3. **The view names its components.** `COLUMNS` and `CARD` are components. A view assumes that the host has them (Nico, 13:33: "here it says card … that's the available components … that we assume to be available"). §2.6 makes that a declared need.

The node names in `BODY` are open on purpose. The format of the body is James's ground. We's template schema is one body format. This file only fixes the frame: `NAME`, `FOR`, `SLOT`, `BODY`, and the rule that actions come from `/CAN`.

### 2.5 Governance

<span class="tag de">DESIGN</span> · We has this today as a space **policy** (`packages/backend-system/shared/src/policy.ts`). The tree below is that policy, said as a tree.

Governance in a bundle is a *default*. When a bundle is installed, its governance becomes the scope's policy unless the scope has one. After that, the group changes it the same way it changes anything: with an EMIT that the policy allows.

```
GOVERNANCE
  ROLE ( NAME "reviewer", ?DESCRIPTION "…" )
  ROLE ( NAME "muted" )
  PERMISSION ( ACTION "Task.create",   BY member )
  PERMISSION ( ACTION "Task.edit",     BY author, BY ( ROLE "reviewer" ),
               WHEN ( CHANGE ( NOT "title" ) ) )
  PERMISSION ( ACTION "*.create",      BY member, EXCEPT ( ROLE "muted" ) )
  PERMISSION ( ACTION "Delivery.approve", BY ( ROLE "reviewer" ) )
  AMEND ( FLOW "Amendment" )            how this governance itself is changed
```

- **Actions are named, not invented.** Every shape has `<Shape>.create`, `.edit`, `.delete`, and `<Shape>.<relation>.add` / `.remove`. Every flow transition is `<Flow>.<action name>`. This is We's rule, and it extends to flows with one line.
- **Only allow, no deny.** Nothing is allowed that no permission allows. `EXCEPT` takes people out of a permission (a mute). This is We's rule.
- **Governance is not in the template.** Nico, 13:41: "it doesn't make sense to describe governance in the template." It is in the bundle, beside the shapes and flows, and the scope runs it.
- **Governance changes through a flow.** `AMEND` names the flow that changes the policy. This joins the two halves that Nico named: flows are the dynamics, governance says who may move them, and the change of governance is itself a dynamic. We has the classes for this today (`Policy`, `Amendment`, `Role`, `RoleGrant` in the Coasys Team neighbourhood).
- **Grants are the per-agent part.** A `GRANT` (draft §8.16) is a signed tree in the giver's home scope: "this bot may EMIT `/UPDATE(INSTANCE, SET(RATING))`". Governance says what a role may do in the scope. A grant says what one agent lets another agent do in its name. `/CAN` uses both (§4.2).

Pattern for governance parts:

```
/GOVERNANCE/PERMISSION(ACTION, +BY, *EXCEPT, ?WHEN)
BY = member | author | anyone | ROLE "<name>"
```

### 2.6 Needs: languages, components, other bundles

A bundle says what it needs from outside. A runtime that does not have something refuses the install with a reason, or installs and marks the part that cannot work.

```
NEEDS
  LANGUAGE  ( ADDRESS bafybei…q4a, FOR "Task.pr", ?ROLE resolver )
  COMPONENT ( NAME "CARD",    ADDRESS bafybei…k2m, ?FALLBACK "LIST_ITEM" )
  COMPONENT ( NAME "COLUMNS", ADDRESS bafybei…7xz )
  BUNDLE    ( ADDRESS bafybei…comments, VERSION "^1" )
```

- **A language** by its address (draft §6.5). A property with `RESOLVE_VIA` or a shape with `STORED_BY` needs that language.
- **A component** by name and address. Nico, 13:33: if I make my own component and want others to use it "in an agent centric peer to peer way that doesn't exclude centralized stores. That would be a language." So a component is published to a language, and its address names that language. A host that has a component of that name built in can use its own. The address is how a host that does not have it gets it.
- **Another bundle**, for example a Comments bundle that a Tasks bundle reuses. A version range says which versions fit.
- James's "modules" and "engines" (13:35) are needs of this kind. Whether a host module is a `COMPONENT` or a fourth kind is open (§6, Q5).

We computes "what a bundle needs" from its templates at install (`judgeBundle`) and does not trust a list in the file. The two fit: the `NEEDS` list is what the author *claims*, and a host SHOULD check it against a walk of the views (`/BUNDLE/VIEW/%<c: COMPONENT_REF>`). The install screen shows the result of the walk.

---

## 3 · The bundle as a thing that travels

### 3.1 By receptor

| Receptor | What it does with a bundle |
|---|---|
| **AGENT** | signs it as author; installs it in a scope; holds grants that `/CAN` reads |
| **LANGUAGE** | stores it and gives it an address (a resolver); a component language holds components |
| **PERSPECTIVE** | installs it (EMIT), runs it, answers DESCRIBE with it and `/CAN` from it |

### 3.2 Address

<span class="tag de">DESIGN</span>

A bundle is an expression in a language, like a file. Its address has the form of every address (draft §6.5):

```
<bundle language>:<cid of the bundle's canonical encoding>
bafybei…bnd:bafyrei…t9c
```

- The rest of the address is the content identifier of the canonical encoding of the tree (draft §8.5). So an address names exactly one version, and anybody can check that the bytes fit the address.
- Fetching a bundle is `RESOLVE ( GET <address> )`. Publishing one is `RESOLVE ( PUT ( LANGUAGE <bundle language>, VALUE <BUNDLE tree> ) )`.
- A central store can be a bundle language too. It is then a resolver that is not agent-centric, and what it returns has `VIA` (§3.6).

### 3.3 The text file

The exchange format is a UTF-8 text file in the tree notation of this spec (decision in the call, 12:54). Its name ends in `.sdna`. JSON import and export are allowed. A runtime reads the tree, not the text: two files that give the same tree are the same bundle, and the CID is taken over the canonical encoding, not over the text.

### 3.4 Versioning

```
HEADER ( NAME "Tasks", VERSION "1.2.0", SUPERSEDES <address of 1.1.0> )
```

- **`VERSION`** is semver over the bundle's meaning:
  - **patch**: views and descriptions change; no shape, flow or governance changes;
  - **minor**: things are added (a property that is not required, a state, a transition, a view);
  - **major**: something is removed or made stricter (a property becomes required, a state is removed, a permission is narrower).
- **`SUPERSEDES`** points to the previous version by address. The chain is the history. Two authors who both supersede 1.1.0 make a fork; a scope shows both and the group picks one.
- **A scope can run two versions at the same time.** Instances do not carry a bundle version. A shape matches by structure and by `CLASS`. So data written under 1.1.0 is still found by 1.2.0 if the structure fits. This is why bundles do not need flags: a version change does not re-tag data.
- **An upgrade is an EMIT**: `EMIT ( INSTALL ( BUNDLE <new address>, REPLACES <old address> ) )`. The scope's governance decides who may do it (`Bundle.install` is a governance action, like `Policy.edit`: no wildcard reaches it).

### 3.5 Install

```
EMIT ( INSTALL ( BUNDLE <address> ) )            → RECEIPT ( ID <installation> )
                                                 | REFUSAL ( KIND not-supported, WHAT "NEEDS/COMPONENT" )
                                                 | REFUSAL ( KIND not-allowed,   WHAT "INSTALL" )
DESCRIBE → DESCRIPTION ( SOCIAL_DNA ( …, *INSTALLED ( BUNDLE <address>, VERSION, BY <did>, AT "…" ) ), … )
```

Installing puts the bundle's shapes, flows and views into the scope's social DNA, each with the bundle's provenance. Today a scope gets its social DNA with one EMIT per shape and flow (API.md §3.7, §3.8). `INSTALL` is the same, in one batch, with the bundle as the source.

### 3.6 Provenance and signing (the agent-centric part)

This is what the 10 Dec draft did not have (C3). It uses draft 2 §3.2 to §3.6 without change.

```
BUNDLE {PROVENANCE ( AUTHOR <did:key:z6MkNico>, TIME "2026-12-14T15:00:00.000Z",
                     COVERS tree, COVERED <cid>,
                     PROOF ( PROOF_KEY …, PROOF_SIGNATURE …, ?PROOF_ANCHOR … ) )}
  …
```

- **The root covers the whole tree** (`COVERS tree`). One signature proves every shape, flow and view in it. A changed byte breaks the proof.
- **Levels** (draft §3.5) say how much stands behind a bundle:

| Level | When | What a scope does |
|---|---|---|
| `verified` | the signature checks out and the author resolves through the agent language | installs it if governance allows |
| `signed` | the signature checks out, the author does not resolve | installs it only if the scope's governance says so |
| `hosted` | it came from a central store, with `VIA <store>` and no proof by the author | the same, and the install screen says "from `<store>`, not signed by its author" |
| `unsigned` | none of the above | refused by default |

- **A non-agent-centric source stays inside the spanning layer.** Nico, 13:27: a central server can "name their host", or name the user "but I don't have a key for that. So the signature is broken", and say so with `VIA`. It does not have to pretend. The level is `hosted`.
- **Parts can have other authors.** A group can add a view to an installed bundle. That view is a statement by its own author. The instance rule (draft §8.17.5) gives the bundle one author (the root's) and lets each part keep its own.
- **Flows do not count unsigned statements.** A `CONSENSUS_RULE` counts distinct authors at level `signed` or higher. So an action that is open to a `hosted` agent is still shown, and §4 says that its vote does not count (Nico, 13:29).

---

## 4 · What can I do here? Capability discovery

<span class="tag de">DESIGN</span> · nearest code: `OPEN_TRANSITION` in the reference scope (vector 60), `flow_actions` in the AD4M executor, `can()` in We.

### 4.1 The question

Nico, 13:39: "The API needs to enable The writer of the template To say Okay. With this thing. this model or this flow. this node in the tree What can this user do here right now, which is a combination of governance and flows?"

Three things follow from the call:

1. **The template asks.** It does not compute the answer itself.
2. **The runtime answers.** "all of that is happening inside the engine … But at the end … It should give the template a list of things. It can do" (13:41).
3. **The template chooses.** "the template Developer can decide If they want to show all of them, which ones they want to show and in what way" (13:41).

### 4.2 The signal

There is no new signal. "What can I do here" is an ASK, like "who am I" (draft §4.4). The scope has a derived tree `/CAN` for each node, for the agent who asks:

```
ASK ( PATTERN /CAN(AT="<node>", ?FILTER, *<a: ACTION>, *<c: CLOSED>),
      ?ENVELOPE ( LIMIT n, OFFSET n, COUNT ),
      ?LIVE )
→ MATCHES ( ?HANDLE h,
    MATCH ( INSTANCE <node>, SHAPE "CAN",
      a ( ACTION ( NAME, KIND, ?FLOW, ?TO_STATE, OP <emit template>, BECAUSE ( +RULE ) ) ),
      c ( CLOSED ( NAME, KIND, REASON ( KIND, RULE, ?MISSING ) ) ) ) )
```

- **`AT`** is the node: an instance (`<task-1>`), a flow run (`<run-1>`), a collection (`<channel-7>` to ask "may I post here"), or the scope itself (to ask "may I create a Task here").
- **`AS`** is never sent. The scope answers for the agent who asks (draft §8.16.2: "DESCRIBE answers for this caller"). An agent that acts for another (a bot with a grant) gets the answer for itself, narrowed by its grants.
- **`LIVE`** keeps the answer fresh. When a vote arrives, a role is granted or the policy changes, the scope sends a new full answer. The buttons change without the template asking again.
- **DESCRIBE stays as it is.** DESCRIBE says what the scope *can run* (social DNA, capabilities). `/CAN` says what *this agent may do on this node now*. A DESCRIBE answer gets one new capability: `CAN`.
- **`DESCRIBE ( AT <node> )`** is a short form. It gives the same `CAN` tree with the node's shape and flows around it. A template that needs both in one round trip uses it.

### 4.3 The answer

Each `ACTION` is something the agent can do now:

| Child | What it is |
|---|---|
| `NAME` | the governance action name: `Task.edit`, `Delivery.approve`, `Task.comments.add` |
| `KIND` | `create` · `update` · `delete` · `add` · `remove` · `propose` · `accept` · `reject` · `start` |
| `FLOW`, `TO_STATE` | for flow actions |
| `OP` | the EMIT to send, as a tree with holes. A template fills the holes and sends it. An AI agent gets its tool from it. |
| `BECAUSE` | the rules that opened it: the permission, the transition, the role |
| `COUNTS` | for `propose` / `accept`: whether this agent's vote counts toward the consensus rule, and how many more are needed |

Each `CLOSED` is something that exists on this node but is not open now, with the reason:

| `REASON/KIND` | Meaning |
|---|---|
| `not-allowed` | no permission allows it for this agent (or an `EXCEPT` takes it away) |
| `wrong-state` | the flow run is not in the transition's `FROM_STATE` |
| `requires` | the target state's `REQUIRES` pattern does not match; `MISSING` says what is missing |
| `role` | the agent does not hold the `FROM_ROLE` of the consensus rule |
| `level` | the agent's statements are below `signed`, so its vote would not count |
| `grant` | the agent acts for another, and no grant covers this |
| `frozen` | the policy is frozen |

Closed actions are in the answer so that a template can show *why* ("needs a PR link first", "only reviewers approve") and an AI agent can tell a person what to do. A template that does not want them leaves out `*<c: CLOSED>` in its pattern. The scope then MAY skip computing them.

The envelope works as for any ASK (Nico, 13:23: limit and pagination belong in the spanning layer). A node with many actions can be paged.

### 4.4 How flows and governance make the answer: a worked example

The scope has the Tasks bundle of §2 installed. `<task-1>` is in run `<run-1>` of flow "Delivery", in state "review". It has a PR link. One "approve" proposal by Carol exists, with Carol's accept.

People: **Alice** is a member and holds the role `reviewer`. **Dan** is a member. **Erin** is a member who holds `muted`. **Bot** acts for Alice with a grant to comment only.

The scope computes `/CAN` in four steps. Each step is a pattern run in the scope: the one rule (draft §4.1).

```
1 · Candidates from the social DNA
    the shape "Task"            → Task.edit, Task.delete, Task.comments.add
    open transitions of <run-1> → Delivery.approve (review → done)            FROM_STATE = current state
    the live proposal <p-1>     → accept <p-1>, reject <p-1>

2 · Flow checks (per transition)
    REQUIRES of "done"          → none on "done"; "review" needed /TASK(PR): already met
    CONSENSUS_RULE of "done"    → N 2, FROM_ROLE reviewer; 1 of 2 so far (Carol)

3 · Governance (per candidate, for the asking agent)
    PERMISSION ( ACTION "Task.edit", BY author, BY ( ROLE "reviewer" ), WHEN ( CHANGE ( NOT "title" ) ) )
    PERMISSION ( ACTION "Delivery.approve", BY ( ROLE "reviewer" ) )
    PERMISSION ( ACTION "*.create", BY member, EXCEPT ( ROLE "muted" ) )   covers Task.comments.add
    no permission names Task.delete                                          → closed for everyone

4 · Agent checks
    grants of the agent (if it acts for another), level of its key
```

**Alice asks:**

```
ASK ( PATTERN /CAN(AT="<task-1>", *<a: ACTION>, *<c: CLOSED>) )
→ MATCHES ( MATCH ( INSTANCE <task-1>, SHAPE "CAN",
    a ( ACTION ( NAME "Delivery.approve", KIND accept, FLOW "Delivery", TO_STATE "done",
                 OP ( EMIT ( ACCEPT ( PROPOSAL <p-1> ) ) ),
                 COUNTS ( YES, HAVE 1, NEED 2 ),
                 BECAUSE ( RULE "/GOVERNANCE/PERMISSION(ACTION=\"Delivery.approve\")",
                           RULE "/FLOW(NAME=\"Delivery\")/TRANSITION(ACTION_NAME=\"approve\")" ) ) ),
    a ( ACTION ( NAME "Task.edit", KIND update,
                 OP ( EMIT ( UPDATE ( INSTANCE <task-1>, SET ( PR ?, COMMENTS ? ) ) ) ),
                 BECAUSE ( RULE "/GOVERNANCE/PERMISSION(ACTION=\"Task.edit\")" ) ) ),
    a ( ACTION ( NAME "Task.comments.add", KIND add,
                 OP ( EMIT ( CREATE ( SHAPE "Comment", TEXT ?, ON <task-1> ) ) ) ) ),
    c ( CLOSED ( NAME "Task.delete", KIND delete,
                 REASON ( KIND not-allowed, RULE "no permission names Task.delete" ) ) ) ) )
```

Note `SET ( PR ?, … )` without `TITLE`: the permission's `WHEN ( CHANGE ( NOT "title" ) )` is part of the `OP`. A template that builds a form from the `OP` does not show the title field as editable.

**Dan asks** (member, not a reviewer, not the author):

```
→ … a ( ACTION ( NAME "Task.comments.add", KIND add, OP … ) ),
    c ( CLOSED ( NAME "Delivery.approve", KIND accept,
                 REASON ( KIND role, RULE "/FLOW(NAME=\"Delivery\")/STATE(NAME=\"done\")/CONSENSUS_RULE",
                          MISSING ( ROLE "reviewer" ) ) ) ),
    c ( CLOSED ( NAME "Task.edit", KIND update, REASON ( KIND not-allowed, … ) ) ),
    c ( CLOSED ( NAME "Task.delete", … ) )
```

**Erin asks** (muted): `Task.comments.add` is closed with `REASON ( KIND not-allowed, RULE "…EXCEPT ( ROLE \"muted\" )" )`.

**Bot asks** (acts for Alice): it gets Alice's answer cut down by its grant. Only `Task.comments.add` stays open. `Delivery.approve` is closed with `REASON ( KIND grant )`.

**Then Bob, a reviewer, accepts.** The consensus rule is met. The run moves to "done". Alice's LIVE answer changes: "done" has no outgoing transition, so there is no `Delivery.approve` any more. The template did nothing; its button goes away.

**When the run is in "in progress"** and the task has no PR, Alice would see:

```
c ( CLOSED ( NAME "Delivery.submit", KIND propose, TO_STATE "review",
             REASON ( KIND requires, RULE "/TASK(PR)", MISSING ( PATTERN "/TASK(PR)" ) ) ) )
```

The template can show "add a PR link to submit". The `MISSING` pattern says what to add.

### 4.5 Where the answer is computed, and why not in the host

James asked (13:40) whether the host should look this up. Nico (13:40): "If you do it in the host, then you're binding the templates to the host, and then you can't have them be changed between different hosts." James then said (13:42) that by "host" he meant "whatever is able to check governance rules or … flow states".

This file reads that as agreement, and places it:

- **The scope computes `/CAN`.** The scope is where the flows run, where the roles and the policy are statements, and where the writes are checked again. The same code that refuses a write is the code that says the write is open. They cannot disagree.
- **The host only passes the ASK on.** We, the Coasys app, a Moss tool and an AI agent send the same tree and get the same answer. So a template that uses `/CAN` runs in any host that speaks the five signals. That is the portability Nico asked for.
- **The template has no rules.** It has patterns over `/CAN`. It never names a role or a permission.

A host MAY cache `/CAN` answers. It MUST NOT add actions that the scope did not give. It MAY hide actions.

### 4.6 What it means for a template

A template uses `/CAN` in two ways.

**As data in a view** (the view tree of §2.4):

```
CARD ( TITLE <TITLE>,
       ACTIONS ( EACH /CAN(AT=$this, *<a: ACTION(KIND={"accept","propose"})>)
                   BUTTON ( LABEL <a/NAME>, SEND <a/OP> ) ) )
```

**As a check** (what We does today with `can()`): `can("Task.edit", record)` becomes "is there an `ACTION` with `NAME "Task.edit"` in `/CAN(AT=record)`". We's `can()` can keep its signature and read from `/CAN` instead of from a policy object that the template sees. What changes is where the answer comes from:

| | We `can()` today | `/CAN` |
|---|---|---|
| who computes | the host, from the space's policy, in the app | the scope, from policy, flows, roles, grants |
| flows | not included | open transitions, `REQUIRES`, consensus role |
| reasons | yes or no | `BECAUSE` and `REASON` trees |
| live | when the template re-reads `policy` | LIVE answer |
| portable | to hosts that run We's policy code | to any host that speaks the five signals |
| ready-made EMIT | no | `OP` |

The `OP` is also how an AI agent gets its tools. The MCP tool list for a node is the `ACTION` list. AD4M has the first half of this today in `flow_actions` (§5).

### 4.7 The answer for create, and for the scope

`AT` a collection or the scope answers "what can I make here":

```
ASK ( PATTERN /CAN(AT="<channel-7>", *<a: ACTION(KIND="create")>) )
→ a ( ACTION ( NAME "Message.create", KIND create,
               OP ( EMIT ( CREATE ( SHAPE "Message", TEXT ?, ON <channel-7> ) ) ) ) )
  a ( ACTION ( NAME "Delivery.start", KIND start,
               OP ( EMIT ( CREATE ( RUN ( FLOW "Delivery", INSTANCE ? ) ) ) ) ) )
```

`AT` the scope with the governance actions answers "may I change the rules":

```
ASK ( PATTERN /CAN(AT=$scope, *<a: ACTION(NAME={"Policy.edit","Bundle.install","RoleGrant.create"})>) )
→ a ( ACTION ( NAME "Policy.edit", KIND propose, FLOW "Amendment",
               OP ( EMIT ( PROPOSE ( RUN ?, TO_STATE "adopted", OUTPUTS ( POLICY ? ) ) ) ) ) )
```

When the policy is changed through a flow (`AMEND`), `Policy.edit` is a flow action, and `/CAN` says so.

### 4.8 Rules for a scope

1. A scope that lists `CAN` in its capabilities MUST answer `ASK /CAN(AT=…)` for every node it holds.
2. Every `ACTION` it lists MUST be accepted if the agent sends its `OP` with the holes filled and nothing has changed in between. If something changed, the EMIT is refused as usual. (`/CAN` is advice, the write is the check.)
3. A scope MUST compute `/CAN` from the same rules that it uses to check writes.
4. `CLOSED` is optional. A scope that lists it gives the reason kinds of §4.3.
5. `/CAN` is never stored and never synced. Each peer computes it for its own agent.

---

## 5 · Mapping to AD4M and We today

### 5.1 AD4M (`coasys/ad4m@dev` at `c8208dbc3`)

| Part | In AD4M today | Missing |
|---|---|---|
| shapes | `SHACLShape`, `@Model` classes, `add_model` | no flagless rule enforced; no bundle that groups them |
| flows | `SHACLFlow` in the executor, proposals and accepts as signed links, the state derived; MCP tools `flow_state`, `flow_actions`, `flow_proposal_accept` | `ACTIONS` are stored, not run (draft §5.2) |
| views | We templates, stored as `Template` instances in the neighbourhood (`template_read`) | not part of the executor's social DNA; no `FOR`/`SLOT` frame |
| governance | none in the executor. We has it (`Policy`, `Role`, `RoleGrant`, `Amendment` instances; `policy.ts`) | the executor does not know the policy, so it cannot check it on writes or answer with it |
| bundle | We bundles (`we-bundle` JSON, `formatVersion` 2, `bundles/*.bundle.json`), host only | no tree form, no address, no signature, no `SUPERSEDES` |
| needs | We's `judgeBundle` walks templates for what they need | languages and components are not declared |
| install | one `add_model` / `addFlow` call each | one signed `INSTALL` |
| `/CAN` | `flow_actions` returns the transitions whose `fromState` is the current state | it does not check `requires`, `fromRole`, governance, grants or levels; no reasons; not live; no `OP` |
| per-caller answers | the MCP session acts as one agent (`reading_agent`) | DESCRIBE is not per caller |

`flow_actions` is the seed of `/CAN`. It has steps 1 and part of 2 of §4.4. Adding `requires` and `fromRole` is a change inside the executor that already has both (the consensus pass evaluates them). Governance needs the policy to be social DNA that the executor reads.

### 5.2 We, and the gaps for views (C4)

James asked me (12:26) to look at the view infrastructure for gaps. From the code (`we@dev` at `dc766a102`) and the call:

1. **`can()` sees governance, not flows.** `canFrom` in `shared/spacePolicy.ts` evaluates the space policy for the viewer. Task states are a separate path (`taskWorkflow.ts`). A view that wants "what can I do with this task" has to combine two sources. `/CAN` is one source.
2. **`can()` is computed in the host.** It is a pure function over the policy that the template reads (`policy: state('content')`). The code says the write "is checked again when it is made". So the check and the advice are two code paths. In AD4M terms neither runs in the executor.
3. **No reasons.** `can()` returns a boolean. The policy has sentences (`sentences` in `SpacePolicyView`) but not per action and per record.
4. **Views do not declare their components.** A bundle names modules; `judgeBundle` finds what is missing. This works inside We. A Coasys-app view or a Moss view needs the list in the bundle (§2.6).
5. **A view has no `FOR`.** Slots are assigned by people. A host cannot offer "the views that show a Task" without reading each template.
6. **The UX of assigning views to slots** is messy (James, 12:26). That is not a spec matter.

### 5.3 The reference scope (this repo)

- `OPEN_TRANSITION ( ACTION_NAME, TO_STATE, MAY_PROPOSE, ?MAY_ACCEPT )` in `packages/memory-scope/src/flow.ts`, vector 60. `MAY_ACCEPT` already depends on the viewer and the `FROM_ROLE`. That is §4.3 for flows, without governance and without reasons.
- `GRANT` is design only (API.md §1.6).
- So the path to a first `/CAN` here: fold `OPEN_TRANSITION` into `/CAN`, add `REQUIRES` and the reasons, then a `GOVERNANCE` tree and its check on EMIT.

### 5.4 Steps, smallest first

1. Reference scope: `/CAN` for flows only (from `OPEN_TRANSITION`), with `REASON` kinds `wrong-state`, `requires`, `role`. New vectors.
2. Reference scope: `GOVERNANCE` tree, checked on EMIT and in `/CAN`. Port We's `evaluate()` rules (allow only, `EXCEPT`, exact name beats wildcard, governance actions never matched by wildcards). Vectors from We's policy tests.
3. AD4M: `flow_actions` checks `requires` and `fromRole`, and returns reasons. (Not part of this PR. This PR does not touch AD4M or We.)
4. Adapter: `ASK /CAN` over `flow_actions` plus a policy read.
5. The `.sdna` text file: a writer and reader for `BUNDLE`, the CID, `INSTALL` in the reference scope.
6. A We bundle exported as a `BUNDLE` tree, to see what does not fit.

---

## 6 · Open questions

**For Nico and James**

1. **Is `/CAN` an ASK or a sixth signal?** This file says ASK, because "who am I" became an ASK too. A separate signal would make it easier to see in a log. Is that worth a sixth signal?
2. **Should `CLOSED` be in the default answer?** It costs more to compute. It is what lets a template say why.
3. **Who owns the policy: the bundle or the scope?** This file says: the bundle brings a default, the scope owns it after install. James said in the call that he sees governance "as being almost like something separate". Does a bundle bring governance at all, or only name the actions that a policy can refer to?
4. **Flow actions as governance names** (`Delivery.approve`). Does a flow's `FROM_ROLE` stay, or does it move into the policy, so that there is one place that says who may do what?
5. **Components and modules.** Is a host module (James's "engines") a `COMPONENT`, or a fourth kind of need? Is a component published to a language now, or only named?
6. **Space template and app chrome in bundles.** We's bundle carries `app` (the chrome) and templates. Should a `BUNDLE` carry them, or are they a different kind of package that *contains* bundles?
7. **Semver over meaning (§3.4).** Who decides that a change is major: the author, or a check that compares the two trees?
8. **`OP` with holes.** The form of a hole in an EMIT template (`?` above) is not designed. Semtrex captures in reverse, or a separate symbol?

**For James**

9. Which parts of the We template API would change if `can()` read `/CAN`? This file thinks none of its signature, only its source.
10. Does We's `WHEN ( CHANGE ( … ) )` fit in an `OP`, as in §4.4, or should a template read it from `BECAUSE`?

**For Art and Eric** (17 Dec)

11. Is `/CAN` a Ceptr protocol's "expectations that are open to me now"? If so, is there a Ceptr name for it?

---

## 7 · Not verified

- The AD4M and We readings are from a text search of the code, not from running it.
- The call transcript is speech to text. The quotes are as transcribed.
- The `.sdna` file name, the bundle language, `INSTALL`, `/CAN`, `CLOSED`, `COUNTS`, `OP`, `GOVERNANCE`, `NEEDS`, `FOR`, `SLOT` are invented here to show the form.
