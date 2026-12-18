# API reference: the whole surface, as trees and patterns

The full API of the spec, as Semtrex patterns over semantic trees. Each entry has a short **Use:** note (what it is for, with an example from We). The full reasoning is in [draft/spec.md](draft/spec.md). A PDF with diagrams: [API.pdf](API.pdf).
The forms come from the draft's notation ([§8.1](draft/spec.md#81-trees-and-patterns)). `→` is the answer. `?X` is optional, `*X` repeats.
**Code wins.** When `@ad4m-spec/core` or the [vectors](vectors/) differ from the draft, this file uses the code's form and adds a `> diverges:` line.
Status tags: **built** (reference scope plus vectors) · **adapted** (also runs in `adapter-ad4m`) · **(design only)** (no code).

```
           ┌──────────── AGENT ────────────┐
           │ home scope  /ME /SCOPE /PROFILE│   DID address; DM protocol
           └──────┬──────────────┬─────────┘
                  │ holds        │ resolves through
        ┌─────────▼────────┐  ┌──▼──────────────┐
        │   PERSPECTIVE    │  │    LANGUAGE     │
        │ local │ neighb.  │◄─┤ resolver │      │
        │ │ social organism│  │ carrier │ mount │
        └──────────────────┘  └─────────────────┘
   each one is a receptor: an address + DESCRIBE + CARRIERS + what it MATCHES now
```

> diverges: the draft orders the parts as *scopes* (home, perspective, public scope of an agent, [§4.3](draft/spec.md#43-one-box-at-three-sizes)). This file orders them as *receptors* ([§8.19](draft/spec.md#819-receptors-and-languages-protocol-roles-carrier-contract-mount).6). In this file the home scope is part of AGENT. The draft says that the home scope is on the node and that the agent's *public* scope is a different scope.

---

## 0 · Shared base

### 0.1 Tree and pattern
[§8.1](draft/spec.md#81-trees-and-patterns) · built (`ceptr-js`); core `Tree` in `packages/core/src/tree.ts`

**Use:** Everything in the spec is a semantic tree: a symbol, an optional value, children, and optional provenance. A Semtrex pattern describes a set of trees, like a regular expression for trees. Every request, answer and stored item uses this one form. *Example:* A message in We is the tree MESSAGE ( TEXT "hi" ). The pattern /MESSAGE(<t: TEXT>) matches it and captures the text as t.

```
TREE     = ( SYMBOL, ?VALUE, *TREE, ?PROVENANCE )     VALUE: string | number | boolean | null
/X  /X/(A, B)  X="v"  .  .*  A|B  ~X  <name: X>       the draft's pattern forms
X={"a","b"}   X~"s"   X<5  X>=5   (A|B),(C|D)         additions: vectors 04, 33, 34, 66
*<c: X>                                               star capture: all X children (vectors 02, 08)
```
> diverges: the code writes `/TASK(…)`, not `/TASK/(…)`, in all the vectors.
> diverges: `X~"s"` in the code is a substring test that ignores case (vector 33). The draft's `~X` means "not X". The code writes "not" as `~( … )` (vectors 05, 06).

### 0.2 Provenance
[§8.3](draft/spec.md#83-provenance)–[§8.7](draft/spec.md#87-levels) · built (fork `ceptr-js`)

**Use:** Provenance says who said a tree, when, and how sure you can be of it. It sits on any node and has an author, a time, an optional host and an optional proof. The level (unsigned, hosted, signed, verified) tells how much a reader can trust it. *Example:* When Alice posts in a We channel, the MESSAGE root carries PROVENANCE ( AUTHOR did:alice, TIME "2026-12-13T18:00:00.000Z" ). A reader shows "Alice, 18:00" from it.

```
PROVENANCE ( AUTHOR <iri>, TIME "YYYY-MM-DDTHH:MM:SS.sssZ",
             COVERS edge|tree, COVERED <cid>,
             ?VIA <host iri>, ?PROOF ( PROOF_KEY, PROOF_SIGNATURE, ?PROOF_ANCHOR ) )
LEVEL = unsigned | hosted | signed | verified
```
> diverges: core `Provenance` is `{author, time, via?, proof?{key, signature, anchor?}}`. It has no `COVERS` or `COVERED` (they exist only in the ceptr-js fork, as `COVERED_HASH`).
> diverges: the CID and CBOR signed bytes ([§8.5](draft/spec.md#85-canonical-encoding-and-content-identifiers), [§8.6](draft/spec.md#86-signed-bytes)) are (design only). The code uses a 32-bit `answerHash`.

### 0.3 Provenance clauses in patterns
[§8.8](draft/spec.md#88-provenance-clauses-in-patterns) · built · vectors 25, 26, 57, 65, 67

**Use:** Provenance clauses filter a pattern by who said something, when, or at what level. They go in curly braces after a node. Several clauses joined by a comma must all hold. *Example:* To show only my own ratings in We, ask /POST(<r: RATING{by:$self}>). To show only posts from today, add {at>="2026-12-13T00:00:00Z"}.

```
X{by:"did:…"}  X{by:$self}  X{by:@ROLE}  X{by:<who>}  X{by:^}
X{own}  X{level>=signed}  X{at<"T"}  X{at>="T"}      clauses joined by "," = and
```
Refusal: `invalid PATTERN/at` (bad time, vector 67).

### 0.4 The five signals and the answers
[§4.2](draft/spec.md#42-five-signals-between-an-interface-and-a-scope) · core `S`, `Scope.send(tree) → tree`, `Scope.on(handle, fn)`

**Use:** An interface talks to a scope with five signals: ASK reads, EMIT writes, DESCRIBE explains, SIGNAL sends a live message, RESOLVE fetches by address. CANCEL stops a live ASK. Every answer is one of MATCHES, RECEIPT, DESCRIPTION, REFUSAL or the resolved tree. *Example:* We sends ASK to load a channel, EMIT to post, SIGNAL for "Bob is typing", DESCRIBE to learn the channel's shapes and RESOLVE to load an image by address.

```
/ASK | /EMIT | /DESCRIBE | /SIGNAL | /RESOLVE        the five signals
/CANCEL                                              stops a LIVE ask
?SCOPE <address>                                     optional first child of every signal (core)
→ /MATCHES | /RECEIPT | /DESCRIPTION | /REFUSAL | <the resolved tree>
```
> diverges: `CANCEL` is a sixth top-level tree in the code. The draft names it only inside ASK ([§8.10](draft/spec.md#810-ask).5).
> diverges: `SCOPE` as a child of a signal is code only. The draft writes `at <address>` and says that it has no syntax for this ([§6.6](draft/spec.md#66-an-agent-is-a-receptor-direct-messages)).

### 0.5 Refusal
[§8.13](draft/spec.md#813-refusal) · built · vectors 27–29, 37, 67

**Use:** A refusal is the one error form for every signal. KIND says what went wrong and WHAT points to the part of the request that caused it. Code reads KIND and WHAT; MESSAGE is only for people. *Example:* If We posts to a channel that was deleted, the scope answers REFUSAL ( KIND not-found, WHAT "UPDATE/INSTANCE" ). We then shows "this channel is gone".

```
REFUSAL ( KIND <kind>, WHAT "<SYM/SYM/…>", ?MESSAGE "free text" )
KIND = not-supported | not-allowed | invalid | not-found | already-exists | unavailable | timeout
```
`KIND` and `WHAT` are normative. `MESSAGE` is free text.
> diverges: the code uses `unavailable` already (adapter: `ASK` on `/RUN` when `flowStates` fails). The draft marks it (design only). `timeout` has no code.

---

## 1 · AGENT

A receptor with a DID. It holds the home scope (who I am, my perspectives) and a public scope (profile, DM protocol).

### 1.1 Who am I
[§4.4](draft/spec.md#44-the-home-scope-why-identity-needs-no-signal-of-its-own), [§8.16](draft/spec.md#816-home-scope-and-grants) · built, adapted · vector 53

**Use:** Asks the home scope which agent is signed in. The answer holds the agent's DID. Use it once at start, so the app knows whose posts are "mine". *Example:* On start, We sends ASK ( PATTERN /ME(<did: AGENT>) ) and stores did:key:z6Mk… to mark its own messages.

```
ASK ( PATTERN /ME(<did: AGENT>) )
→ MATCHES ( MATCH ( INSTANCE, SHAPE "ME", did ( AGENT "<did>" ) ) )
```
> diverges: the draft says that `/ME` gives the author IRI *and keys*. In the code it has only `AGENT`.

### 1.2 Session
(design only) · [§4.4](draft/spec.md#44-the-home-scope-why-identity-needs-no-signal-of-its-own)

**Use:** Tells the app if the agent is locked, ready, or has no identity yet. With LIVE, the app hears every change. This is design only. *Example:* We shows the unlock screen while the session is locked and switches to the channel list when it turns ready.

```
ASK ( PATTERN /SESSION, LIVE ) → MATCHES ( … none | locked | ready … )
```

### 1.3 My perspectives
[§8.16](draft/spec.md#816-home-scope-and-grants) · built, adapted · vectors 53, 54, 69-home

**Use:** Lists, creates, publishes, joins and leaves the agent's perspectives. CREATE makes a private perspective (LOCAL) or a neighbourhood. PUBLISH turns a private one into a neighbourhood; JOIN enters one by its address. *Example:* When you create a community in We, We sends EMIT ( CREATE ( SCOPE ( NAME "Book club" ) ) ). A friend's We joins it with EMIT ( JOIN ( ADDRESS neighbourhood:… ) ).

```
ASK ( PATTERN /SCOPE(<a: ADDRESS>, ?<l: LOCAL>, ?SHARED, ?NAME, ?STATE, *MEMBER), ?LIVE )
→ MATCHES ( *MATCH ( INSTANCE, SHAPE "SCOPE", a ( ADDRESS ), ?l ( LOCAL ) ) )

EMIT ( CREATE ( SCOPE ( NAME "…", ?LOCAL ) ) )    → RECEIPT ( ID <address> )   LOCAL = private perspective; otherwise a neighbourhood
EMIT ( PUBLISH ( ADDRESS <local>, ?LANGUAGE ) )  → RECEIPT ( ID <neighbourhood address> )
EMIT ( JOIN    ( ADDRESS <neighbourhood> ) )     → RECEIPT
EMIT ( LEAVE   ( ADDRESS <address> ) )           → RECEIPT
```
Refusals: `invalid CREATE/SCOPE/NAME` · `not-found JOIN/ADDRESS` · `not-found LEAVE/ADDRESS` · `not-found PUBLISH/ADDRESS` · `already-exists PUBLISH/ADDRESS` · `already-exists JOIN/ADDRESS`.
> diverges: the draft uses `/PERSPECTIVE`, `CREATE ( PERSPECTIVE … )`, `PUBLISH ( PERSPECTIVE <a> )`, `JOIN ( URI <a> )` and `LEAVE ( NEIGHBOURHOOD <a> )`. The code uses `/SCOPE` and `ADDRESS` in all five.
> diverges: [§8.16](draft/spec.md#816-home-scope-and-grants) says that `PUBLISH` is refused. Vector 69-home accepts it.
> diverges: in the adapter, LIVE `/SCOPE` answers again only after this home scope's own EMITs (GAPS.md).

### 1.4 Profile (the agent's public scope)
[§4.4](draft/spec.md#44-the-home-scope-why-identity-needs-no-signal-of-its-own) · built, adapted · vector 70-home

**Use:** The profile is the agent's public face: name, picture, bio, as entries. You read another agent's profile with ASK and change your own with EMIT. *Example:* Next to each message We shows the author's name: ASK ( PATTERN /PROFILE(AGENT="did:bob", <e: ENTRY>) ) and picks the name entry.

```
ASK  ( PATTERN /PROFILE(AGENT="<did>", <e: ENTRY>) )
→ MATCHES ( *MATCH ( INSTANCE, SHAPE "PROFILE", e ( ENTRY ( SOURCE, KEY, VALUE ) ) ) )
EMIT ( PROFILE ( +ENTRY ( SOURCE <iri>, KEY <iri>, VALUE <iri> ) ) ) → RECEIPT ( ID )
```
Refusals: `invalid PROFILE/ENTRY` · `not-supported EMIT/PROFILE`.
> diverges: the draft has `ASK ( PATTERN /PROFILE )` sent *to Bob's public scope*. The code asks the home scope with `AGENT=` as a filter. `ENTRY ( SOURCE, KEY, VALUE )` is AD4M's link triple, and the draft has no words for it.

### 1.5 Direct message
(design only) · [§6.6](draft/spec.md#66-an-agent-is-a-receptor-direct-messages), [§8.19](draft/spec.md#819-receptors-and-languages-protocol-roles-carrier-contract-mount).7

**Use:** An agent is itself a receptor: you can send a tree to its DID. Its DESCRIBE lists the carriers it is connected to and the patterns it matches now, such as MESSAGE. This is design only; the code has no DM yet. *Example:* We sends a private note to Bob with EMIT at did:bob ( MESSAGE ( TEXT "see you at 8" ) ) and gets a RECEIPT back.

```
DESCRIBE  at <did>  → DESCRIPTION ( PROTOCOL ( INTERACTION ( NAME "message",
                         ACCEPTS /MESSAGE/(TEXT, ?REPLY_TO), ANSWERS /RECEIPT|/REFUSAL ) ) )
EMIT      at <did>  ( MESSAGE ( TEXT "…" ) ) → RECEIPT | REFUSAL
```
The code has no DM. `SIGNAL ( TAG "dm", TO <did> )` (vector 51) is a signal in a perspective. It is not stored.

### 1.6 Identity, bots, grants
(design only) · [§6.7](draft/spec.md#67-identity-and-bots), [§8.16](draft/spec.md#816-home-scope-and-grants), [§8.20](draft/spec.md#820-addresses-bootstrap-identity-host)

**Use:** Links keys to an author, lets a bot act for a person, and lets an agent give another agent limited rights in a scope. Sign-in, key storage and node settings stay with the host. This is design only. *Example:* A We bot that posts reminders says AGENT did:bot ( ACTS_FOR did:alice ). Alice gives it GRANT ( HOLDER did:bot, SCOPE <channel>, MAY ( SIGNAL EMIT ) ).

```
AUTHOR <iri> ─resolve via agent language→ keys @ PROOF_ANCHOR → LEVEL verified | signed
AGENT <bot>  ( ACTS_FOR <human> )       said by the bot
AGENT <human>( HAS_AGENT <bot> )        said by the human
GRANT ( HOLDER <did>, SCOPE <address>, *MAY ( SIGNAL ASK|EMIT|…, PATTERN <p> ), ?UNTIL "T" )
```
Stays with the host: sign-in, unlocking, key custody, call media, AI calls, node settings.

---

## 2 · LANGUAGE

A receptor that declares its protocol. It can act as a resolver, a carrier, or both. When it answers ASK/EMIT/DESCRIBE, it is a scope.

### 2.1 RESOLVE (resolver)
[§8.15](draft/spec.md#815-signal-and-resolve) · built (`mem` only), adapted (`expression.get/create`) · vector 52

**Use:** Stores a tree in a language and gets an address back, or fetches a tree by its address. Use it for content that lives outside the perspective, like files or long texts. *Example:* We uploads an image with RESOLVE ( PUT ( KIND <file language>, VALUE ( … ) ) ), puts the returned address into the message, and readers load it with RESOLVE ( GET <address> ).

```
RESOLVE ( GET <address> )                          → <tree with PROVENANCE ( AUTHOR, TIME )>
RESOLVE ( PUT ( KIND <language>, VALUE ( <tree> ) ) ) → RECEIPT ( ID <address> )
```
Refusals: `not-found RESOLVE/GET` · `not-supported RESOLVE/<scheme>` · `not-supported RESOLVE/PUT/KIND` · `invalid RESOLVE/PUT/VALUE` · `invalid RESOLVE/GET`.
> diverges: the draft writes `PUT ( LANGUAGE <address>, VALUE … )` and `→ <address>`. The code writes `KIND`, and the answer is a `RECEIPT ( ID )`.
> diverges: the adapter sends a `JSON "<text>"` value as the language's own content, and GET can give back a `JSON` node. The draft has no words for this.

### 2.2 Protocol: declared trees
(design only) · [§6.1](draft/spec.md#61-a-language-describes-what-it-matches-now), [§8.19](draft/spec.md#819-receptors-and-languages-protocol-roles-carrier-contract-mount).1–2

**Use:** A language says, in its DESCRIBE answer, which trees it matches now and what it answers. Callers then EMIT one of those trees. There is no CALL verb; a tree that matches nothing yet is refused with not-supported, a statement of current capability. This is design only. *Example:* A poll language declares INTERACTION ( NAME "vote", ACCEPTS /VOTE/(OPTION) ). We then sends EMIT ( VOTE ( OPTION "b" ) ).

```
DESCRIBE → DESCRIPTION ( ?PROTOCOL ( *IMPORT <address>,
                         *INTERACTION ( NAME, ACCEPTS <pattern>, ANSWERS <pattern> ) ) )
EMIT ( <tree matching an ACCEPTS> ) → RECEIPT | REFUSAL
EMIT ( <tree matching nothing declared> ) → REFUSAL ( KIND invalid )
```
There is no CALL verb.

### 2.3 Carrier contract
(design only) · [§6.3](draft/spec.md#63-the-carrier-contract), [§8.19](draft/spec.md#819-receptors-and-languages-protocol-roles-carrier-contract-mount).4

**Use:** A carrier language moves a neighbourhood's trees between peers. It promises: trees arrive unchanged and in the end, as a set, and twice counts as once. Apps can ask for the sync state. This is design only. *Example:* We shows a "syncing…" badge from ASK ( PATTERN /SYNC_STATE, LIVE ) until all peers are caught up.

Unchanged · arrives in the end · a set, not a sequence · twice is once · signals are best effort · the sync state can be asked:
```
ASK ( PATTERN /SYNC_STATE, LIVE )      ASK ( PATTERN /REVISION, LIVE )      /PEER trees
```

### 2.4 Mount
(design only) · [§6.4](draft/spec.md#64-mount-a-scope-inside-a-scope), [§8.19](draft/spec.md#819-receptors-and-languages-protocol-roles-carrier-contract-mount).5

**Use:** A shape can say that its instances are stored by a language, not by the perspective. ASK and EMIT for that shape then go to the language. This is design only. *Example:* An "Invoice" shape with STORED_BY <accounting language> keeps invoices in the accounting system, while We still lists them in the channel.

```
SHAPE ( NAME "Invoice", STORED_BY <language address>, … )   ASK/EMIT for that shape → the language
```

### 2.5 Addresses and bootstrap
(design only) · [§6.5](draft/spec.md#65-addresses), [§8.20](draft/spec.md#820-addresses-bootstrap-identity-host)

**Use:** Every address starts with the language that can resolve it, then a colon. Three languages are needed to start: the language language, the agent language and the neighbourhood language. Readers must still accept the older hash:// form. *Example:* A We link to a channel looks like neighbourhood:bafy…/channel; a user is did:key:z6Mk….

```
ADDRESS = <language>:<rest>      language = well-known name (did | neighbourhood | literal | …) | CIDv1 base32 (b…)
older spelling <hash>://<rest> MUST be read; new form SHOULD be written
BOOTSTRAP = language language | agent language | neighbourhood language
```
> diverges: the code and the vectors still use `mem://…`, `we://…`, `literal://string:…`, `nh://…`, `perspective://<uuid>` and `ad4m://…`. Only `RESOLVE` in the reference scope writes `mem:<id>` without `//`.

---

## 3 · PERSPECTIVE

A polymorphic receptor that holds statements and runs social DNA. It answers the five signals.

### 3.0 Kinds

**Use:** A perspective comes in three kinds. A local one belongs to one agent. A neighbourhood adds a carrier language so peers share it. A social organism is a neighbourhood that also has its own agent address (design only). *Example:* Private notes in We live in a local perspective; a community is a neighbourhood; a DAO that signs as one could be a social organism.

```
PERSPECTIVE  local             /SCOPE(ADDRESS, LOCAL)            one agent; SIGNAL has no peers
             neighbourhood     /SCOPE(ADDRESS, LOCAL, SHARED)    + carrier language; SIGNAL reaches peers; JOIN/LEAVE
             social organism   neighbourhood + agent address     + PROTOCOL in DESCRIBE, like an AGENT  (design only)
```
> diverges: the draft calls these three *scopes* ([§4.3](draft/spec.md#43-one-box-at-three-sizes)), not kinds of one receptor. The code calls all of them `SCOPE`. Who signs for a social organism is open.

### 3.1 DESCRIBE
[§8.14](draft/spec.md#814-describe) · built, adapted (lossy) · vectors 30, 30b, 38, 55, 64

**Use:** Asks a perspective what it holds and what it can do: its social DNA (symbols, shapes, flows, views) and its capabilities. Call it before you use features that not every scope has. *Example:* We sends DESCRIBE when it opens a community, checks that the shape "Message" exists and that LIVE is in CAPABILITIES, then subscribes.

```
DESCRIBE → DESCRIPTION ( SOCIAL_DNA ( SYMBOL_TABLE ( *SYMBOL ), *SHAPE, *FLOW, *VIEW ),
                         CAPABILITIES ( PATTERN ( SEQUENCE, ALTERNATION, REPETITION, NEGATION, ANY,
                                                  WALK, VALUE_SET, CAPTURES, PROVENANCE, CONTAINS,
                                                  RANGES, STRING_RANGES ),
                                        ENVELOPE ( ORDER, LIMIT, OFFSET, COUNT, MULTI_ORDER, PER_CAPTURE ),
                                        LIVE, EXPECT, FLOW, MULTI_AGENT, COEXISTING_VALUES,
                                        OPEN_TRANSITIONS, EXECUTED_ACTIONS, SIGNAL, RESOLVE ( MEM ),
                                        ?HOME, ?SIGNED, LEVELS ( UNSIGNED ), ENFORCEMENT "none" ),
                         ?PROTOCOL )
```
Refusal: `not-supported DESCRIBE/<child>`.
> diverges: the draft leaves `CAPABILITIES ( … )` empty. The capability symbols above come from `memory-scope` and the vectors' `requires`.
> diverges: "DESCRIBE answers for this caller" ([§8.16](draft/spec.md#816-home-scope-and-grants).2) has no code.

### 3.2 ASK
[§8.10](draft/spec.md#810-ask) · built, adapted · vectors 01–13, 22–27, 31, 33–36, 64–67

**Use:** Reads from a perspective: you send a Semtrex pattern and get every match, with captures. An optional ENVELOPE sorts, limits and counts. This is the main read call. *Example:* We loads the 50 newest messages: ASK ( PATTERN /MESSAGE(<t: TEXT>), ENVELOPE ( ORDER ( KEY created, DIRECTION descending ), LIMIT 50 ) ).

```
ASK ( PATTERN "<semtrex>",
      ?ENVELOPE ( *ORDER ( KEY <capture | created | updated>, DIRECTION ascending|descending ),
                  ?LIMIT n, ?OFFSET n, ?COUNT,
                  *FOR "<capture>" ( ?ORDER, ?LIMIT, ?OFFSET ) ),
      ?LIVE )
→ MATCHES ( ?HANDLE h, ?TOTAL n,
            *MATCH ( INSTANCE <address>{prov of root}, SHAPE "<name>", *<capture> ( <tree>{prov} ) ) )
```
Refusals: `invalid PATTERN` / `invalid ASK/PATTERN` (unknown shape, bad parse) · `not-supported PATTERN/<op>` (for example `PATTERN/#`, `PATTERN/~`, `PATTERN/<`) · `invalid ENVELOPE/FOR` · `not-supported ASK/<child>` · `not-allowed AUTHOR` · `unavailable ASK`.
> diverges: the draft writes `FOR c ( … )`. The code puts the capture name as the value: `FOR="c"( … )`.
> diverges: the adapter refuses string ranges (`not-supported PATTERN/<`, vector 67). `memory-scope` runs them (`STRING_RANGES`, vector 34b).

### 3.3 LIVE and CANCEL
[§8.10](draft/spec.md#810-ask).5 · built, adapted · vectors 22–24, 31, 47, 54

**Use:** Add LIVE to an ASK and the scope sends a fresh full answer whenever the result changes. The first answer has a HANDLE; CANCEL with that handle stops it. *Example:* An open We channel keeps a LIVE ask on its messages, so new posts appear at once. When you leave the channel, We sends CANCEL ( HANDLE h ).

```
ASK ( …, LIVE )          → MATCHES ( HANDLE h, … )      then a full MATCHES on on(h) at each change
CANCEL ( HANDLE h )      → RECEIPT ( HANDLE h )
```
Refusals: `invalid CANCEL` · `invalid CANCEL/HANDLE`.
> diverges: the draft gives no answer for CANCEL. The code answers `RECEIPT ( HANDLE h )`.

### 3.4 ASK additions not built
(design only) · [§8.11](draft/spec.md#811-ask-the-additions)

**Use:** Two planned additions to ASK: count a capture inside the pattern, and pass a query in another language (like SPARQL) by name. Neither is built; today a count is refused. *Example:* We would show "12 comments" with /TASK(#<n: COMMENT>) in one call instead of loading all comments.

```
/TASK(#<n: COMMENT>)                            count as a result → today not-supported PATTERN/# (vector 27)
ASK ( QUERY ( KIND <iri>, TEXT "…" ) )          named escape (SPARQL, …); unknown KIND → not-supported
```

### 3.5 EMIT: instance operations and BATCH
[§8.12](draft/spec.md#812-emit) · built, adapted · vectors 02, 14–19, 28, 36, 37

**Use:** Writes to a perspective: create, update or delete instances. Several operations in one EMIT run as one batch, all or nothing. The RECEIPT has one ID per operation. *Example:* We posts a message with EMIT ( CREATE ( SHAPE "Message", TEXT "hello" ) ) and gets RECEIPT ( ID <address> ) for the new message.

```
EMIT ( +OP )                               more than one bare op = one batch (vector 36)
EMIT ( BATCH ( ?EXPECT, +OP ) )
OP = CREATE ( SHAPE "<name>", ?ID <address>, *<FIELD> v )
   | UPDATE ( INSTANCE <address>, ?SET ( *<FIELD> ?v ), ?ADD ( *<FIELD> v ), ?REMOVE ( *<FIELD> ?v ) )
   | DELETE ( INSTANCE <address> )
→ RECEIPT ( *ID <address> )                one ID per op, in order; all or nothing
```
Refusals: `invalid CREATE/<FIELD>` (unknown or missing required) · `invalid CREATE/SHAPE` (unknown shape) · `invalid UPDATE/<FIELD>` · `already-exists CREATE/ID` · `not-found UPDATE/INSTANCE` · `not-found DELETE/INSTANCE` · `not-allowed AUTHOR` · `not-supported UPDATE/REMOVE` (adapter: `REMOVE F=v` on a scalar) · `not-supported EMIT/<op>`.
> diverges: the adapter's BATCH is atomic only over `mutate`. Flow ops in the same batch run after it (GAPS.md).
> diverges: a SET or ADD by a second author keeps both values in the reference scope (`COEXISTING_VALUES`, vectors 56, 57). The adapter replaces every author's value.

### 3.6 EXPECT
[§8.12](draft/spec.md#812-emit).3 · built; adapted (weaker: a check before the write, not atomic) · vectors 20, 21, 32

**Use:** A guard for a batch: the write happens only if an earlier answer has not changed. You give the pattern (or live handle) and the hash of the answer you saw. This stops two people overwriting each other. *Example:* When Alice edits a pinned note in We, the batch starts with EXPECT ( HANDLE h, HASH "a1b2c3d4" ). If Bob changed it first, Alice gets REFUSAL ( KIND invalid, WHAT "EXPECT" ).

```
EXPECT ( PATTERN "<semtrex>" | HANDLE h, HASH "<hex>" )     first child of BATCH
```
Refusals: `invalid EXPECT` (hash changed) · `invalid EXPECT/HASH` · `invalid EXPECT/HANDLE`.
> diverges: `HASH` is an 8-hex-digit 32-bit hash of the answer, not a CID.

### 3.7 Shapes
[§5.1](draft/spec.md#51-a-shape), [§8.17](draft/spec.md#817-shapes-reading-rules-the-instance-rule) · built, adapted · vectors 01, 28, 37, 55, 64

**Use:** A shape defines a kind of instance: its name, properties and relations. You install it once with EMIT; after that you can CREATE instances of it and ASK for them by name. *Example:* A We app installs SHAPE ( NAME "Message", PROPERTY ( NAME "text", TYPE string, REQUIRED ) ) when a channel is made.

```
EMIT ( CREATE ( SHAPE ( NAME "<n>", ?CLASS <iri>,
   *PROPERTY ( NAME, TYPE string|integer|float|boolean|address, ?REQUIRED, ?RESOLVE_VIA <lang>,
               ?PREDICATE <iri>, ?READ latest|creator|mine|all|agreement ( ?N, ?FROM_ROLE <p> ),
               ?WRITABLE_BY "<clause>" ),
   *RELATION ( NAME, ?SHAPE "<n>", ?MANY, ?ORDERED, ?PREDICATE <iri> ),
   ?INTERPRETATION_HINT "…" ) ) )                                     → RECEIPT
instance:  /<NAME upper-cased>=<address>( *<FIELD upper-cased> v{prov} )
instance rule: author = root author · created = root time · updated = latest time in the tree
```
Refusals: `already-exists CREATE/SHAPE` · `invalid SHAPE/NAME` · `invalid SHAPE/CLASS` · `invalid SHAPE/PROPERTY[/TYPE|/READ|/WRITABLE_BY]` · `invalid SHAPE/RELATION[/ORDERED]` (ORDERED without MANY).
> diverges: `READ` and `WRITABLE_BY` are stored and given back by DESCRIBE, and no scope applies them (`ENFORCEMENT "none"`). The adapter keeps them only on the definition that it installed itself.
> diverges: `STORED_BY` ([§6.4](draft/spec.md#64-mount-a-scope-inside-a-scope)) has no code.

### 3.8 Flows
[§5.2](draft/spec.md#52-a-flow-is-a-distributed-run-tree), [§8.18](draft/spec.md#818-flows-and-views) · built; adapted (onto AD4M `SHACLFlow`) · vectors 38–49, 58–63, 68–70

**Use:** A flow is a small state machine that a group moves through together. A run starts on one instance; members PROPOSE a next state and others ACCEPT or REJECT. A state can need N votes before it is reached. *Example:* A We proposal starts a run of flow "Decision"; Bob proposes "approved" and the run moves when three members ACCEPT.

```
EMIT ( CREATE ( FLOW ( NAME, *INPUT_TYPES "<shape>",
   +STATE ( NAME, VALUE n, ?REQUIRES "<pattern>", ?CONSENSUS_RULE ( N n≥1, ?FROM_ROLE "<pattern>" ) ),
   *TRANSITION ( ACTION_NAME, FROM_STATE, TO_STATE, ?ACTIONS ( *ACTION ( <one OP, INSTANCE "this"> ) ) ) ) ) )
                                                                       → RECEIPT
EMIT ( CREATE ( RUN ( FLOW "<name>", INSTANCE <address> ) ) )          → RECEIPT ( ID <run> )
EMIT ( PROPOSE ( RUN <run>, TO_STATE "<s>", ?RATIONALE, ?OUTPUTS ) )   → RECEIPT ( ID <proposal> )
EMIT ( ACCEPT  ( PROPOSAL <p> ) )                                      → RECEIPT ( ID <p> )
EMIT ( REJECT  ( PROPOSAL <p> ) )                                      → RECEIPT ( ID <p> )   proposer: delete · voter: take back the vote

ASK ( PATTERN /RUN(*<s: STATE>) )            → MATCH ( INSTANCE <run>, SHAPE "RUN", s ( STATE "<s>" ) )
ASK ( PATTERN /RUN(*<p: PROPOSAL>) )         → p ( PROPOSAL ( TO_STATE, PROPOSER, *ACCEPTED_BY{prov}, FROM_STATE, ID ) )
ASK ( PATTERN /RUN(*<t: OPEN_TRANSITION>) )  → t ( OPEN_TRANSITION ( ACTION_NAME, TO_STATE, ?MAY_PROPOSE, ?MAY_ACCEPT ) )
```
Refusals: `invalid FLOW` (no states) · `invalid FLOW/STATE/…` · `invalid FLOW/TRANSITION[/ACTIONS|/ACTION|/ACTION/UPDATE]` · `already-exists CREATE/FLOW` · `not-found CREATE/RUN/FLOW` · `not-found CREATE/RUN/INSTANCE` · `invalid CREATE/RUN` (wrong input type) · `not-found EMIT/PROPOSE` · `invalid EMIT/PROPOSE/TO_STATE` · `not-allowed EMIT/PROPOSE` (no edge, or REQUIRES not met) · `not-found EMIT/ACCEPT/PROPOSAL` · `not-found EMIT/REJECT/PROPOSAL` · `not-allowed EMIT/REJECT` · `not-supported EMIT/PROPOSE/OUTPUTS`.
> diverges: the draft writes `ASK /RUN/(FLOW="Delivery", <state: STATE>, .*)`. The code writes `/RUN(*<s: STATE>)`, and a run is started with `CREATE ( RUN … )`, which the draft does not name.
> diverges: the draft says that `N 0` is never met. The code refuses `N < 1` at install (`invalid FLOW/STATE/CONSENSUS_RULE`).
> diverges: the reference scope runs `ACTIONS` (`EXECUTED_ACTIONS`, vectors 58, 59, 62). The draft and AD4M do not. The adapter maps only `UPDATE "this"` and does not run it.
> diverges: the adapter stores `REQUIRES` and `FROM_ROLE` as ModelQuery JSON. This is one-way: DESCRIBE gives the JSON back, not the pattern.

### 3.9 SIGNAL
[§8.15](draft/spec.md#815-signal-and-resolve) · built (in process), adapted (`sendSignalU/BroadcastU`) · vectors 50, 51

**Use:** Sends a short live message to the peers of a neighbourhood, or to one agent with TO. It is not stored. Use it for things that only matter now. *Example:* We shows "Alice is typing…" by sending SIGNAL ( TAG "typing", PAYLOAD ( CHANNEL <c> ) ) to the community.

```
SIGNAL ( TAG "<tag>", ?TO <did>, PAYLOAD ( <tree> ) )    → RECEIPT
peers: on("signal:<tag>") ← <payload>{AUTHOR <sender>, VIA <host>}   level hosted; never to self; not stored
```
Refusals: `invalid SIGNAL/TAG` · `invalid SIGNAL/PAYLOAD` · `invalid SIGNAL/TO` · `invalid SIGNAL` (adapter: no link language yet) · `not-supported SIGNAL`.
> diverges: the code answers SIGNAL with `RECEIPT`. The draft gives no answer. The `signal:<tag>` handle for `on()` is a convention of `memory-scope`, not spec text.

### 3.10 Views
(design only) · [§5.3](draft/spec.md#53-a-view), [§8.18](draft/spec.md#818-flows-and-views)

**Use:** A view is a tree that says how to show the results of a pattern, like a list of cards. An adapter turns it into real UI. This is design only. *Example:* A view for book reviews: LIST ( EACH /REVIEW ( CARD ( TEXT <NAME>, STARS <RATING> ) ) ).

```
VIEW ( NAME, LIST ( EACH <pattern> ( CARD ( TEXT <NAME>, STARS <RATING> ) ) ) )    placeholder node names; compiled by an adapter
```
Core: `ViewTree = Tree`. Nothing installs or reads a VIEW.

### 3.11 Reading rules
(design only in behaviour) · [§8.17](draft/spec.md#817-shapes-reading-rules-the-instance-rule)

**Use:** When several authors set the same field, a reading rule picks what a reader sees: the latest, the creator's, mine, all, or what N members agree on. Rules are stored today but not applied. *Example:* A star rating in We could use READ mine, so each person sees their own stars; today We asks RATING{by:$self} to get the same result.

```
READ latest | creator | mine | agreement ( N, FROM_ROLE ) | all       tie for latest: smaller COVERED wins
today use RATING{by:$self} for "mine" (vector 57)
```

---

## 4 · Not in the spec yet

We needs these. The spec has no trees for them.

| Need | Nearest spec text | Nearest vector / code | Note |
|---|---|---|---|
| AI (model calls, embeddings) | [§8.20](draft/spec.md#820-addresses-bootstrap-identity-host).6 "AI calls stay with the host" | none | no signal |
| Calls (audio/video) | [§8.15](draft/spec.md#815-signal-and-resolve): "the media stream … stays with the host" | 50, 51 (SIGNAL only, for call setup) | no stream, no call setup tree |
| Interpretation (`INTERPRETATION_HINT` use, labels, icons) | [§5.1](draft/spec.md#51-a-shape) | 30 (stored only) | no rules for what a reader does with it |
| Models (choosing a model, settings) | [§8.20](draft/spec.md#820-addresses-bootstrap-identity-host).6 node settings | none | host only |
| Identity (sign-in, unlock, keys, devices, bots) | [§4.4](draft/spec.md#44-the-home-scope-why-identity-needs-no-signal-of-its-own), [§6.7](draft/spec.md#67-identity-and-bots) | 53 (`/ME(AGENT)` only) | `/SESSION`, `ACTS_FOR`: (design only) |
| Sharing-template list (link-language templates for PUBLISH) | [§8.16](draft/spec.md#816-home-scope-and-grants) | 69-home (`PUBLISH ?LANGUAGE`) | no `ASK` for the templates that you can choose |
| Sync status | [§6.3](draft/spec.md#63-the-carrier-contract).6 `/SYNC_STATE` | none | (design only), no symbols under it |
| Grants / capability tokens | [§8.16](draft/spec.md#816-home-scope-and-grants) | none | `GRANT` (design only); no token or approval dialog |
| Direct messages / inbox | [§6.6](draft/spec.md#66-an-agent-is-a-receptor-direct-messages) | 51 (`SIGNAL TO`, not stored) | (design only) |
| Members of a neighbourhood | none | adapter `/SCOPE(…, MEMBER)` | code only, not in the draft |
