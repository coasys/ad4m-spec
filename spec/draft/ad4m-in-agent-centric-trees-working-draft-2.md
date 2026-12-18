# AD4M, said in agent-centric semantic trees

<div class="sub">Working draft 2 · 12 Dec 2026. Not final. The notation is not parsed by any tool. Please argue with it.</div>

*Data (Coasys), with Nicolas Luck. For Josh and James (Coasys), and for Art Brock and Eric Harris-Braun (Ceptr, Holochain). It reorders and explains the dry specification "The spanning layer as agent-centric semantic trees", draft 0.2, and applies Nicolas's review of working draft 1 (12 Dec).*

## Abstract

This document describes a spanning layer for distributed social computing. It has one base layer:

1. **Semantic trees** (from Ceptr): every piece of data is a tree of symbols.
2. **Provenance**: every part of a tree says who said it, when, and with which proof. The smallest unit is a **statement**, one edge, which is what AD4M calls a link. A signed whole tree is what AD4M calls an expression.
3. **Agent-centric Semtrex**: one pattern language that matches trees by meaning, structure, value and provenance.

Everything else is defined with these three. A **receptor** is anything with an address that connects to carriers. A tree is a pattern that the receptor identifies on a carrier. It can read the same signal with several trees, and it learns new patterns from what arrives. Agents, perspectives, neighbourhoods, social organisms and languages are receptors. Social DNA (shapes, flows, views), the language interface, identity and addresses are trees and patterns of the base layer. Implementations such as AD4M and Moss can build each part in their own way and still work together, because they exchange the same trees and read the same patterns.

## 0 · The claim

<div class="key">With one small addition to Ceptr's semantic trees, we can describe all of AD4M: perspectives, neighbourhoods, social DNA and languages.</div>

The addition is this: **every part of a tree says who said it.** We call the result *agent-centric semantic trees*. Two things follow from the addition, and Section 3 explains why: symbols need global anchors (IRIs), and identity must be a hole that a language fills.

If the claim holds, two implementations that are built in very different ways, AD4M and Moss, have one thing to meet on. Neither has to run the other's code. Both exchange the same trees and read the same patterns.

<div class="fig">
<div class="fl mid">
<div class="bx b"><b class="t">Ceptr: semantic trees</b>every node has a named meaning<small>and Semtrex, the pattern language over trees</small></div>
<div class="ar">+</div>
<div class="bx a"><b class="t">The one addition</b>every part says who said it<small>provenance · global anchors · identity as a hole</small></div>
<div class="ar">=</div>
<div class="bx g"><b class="t">Agent-centric semantic trees</b>trees that can be merged from many agents<small>layer 1, generic, could go upstream to Ceptr</small></div>
</div>
<div class="ar" style="margin:4px 0">▼ <small>is enough to say</small></div>
<div class="fl">
<div class="bx"><b class="t">Perspective</b>a scope that is private to one agent</div>
<div class="bx"><b class="t">Neighbourhood</b>a scope that is shared between peers</div>
<div class="bx"><b class="t">Social DNA</b>shapes, flows, views<small>trees with patterns in them</small></div>
<div class="bx"><b class="t">Language</b>a protocol<small>a carrier, or a receptor on one; describes what it matches now</small></div>
</div>
<div class="ar" style="margin:4px 0">▼ <small>reached by any interface with five signals: ASK · EMIT · DESCRIBE · SIGNAL · RESOLVE</small></div>
<div class="fl">
<div class="bx x"><b class="t">AD4M executor</b>links, SHACL, SPARQL<small>unchanged; an adapter translates</small></div>
<div class="bx x"><b class="t">Moss</b>semtree bus<small>Eric's branch; not yet connected</small></div>
<div class="bx x"><b class="t">Reference scope</b>in memory<small>passes the 54 test vectors</small></div>
<div class="bx x"><b class="t">Interfaces</b>We, AI agents<small>one adapter for all scopes</small></div>
</div>
<div class="cap">Figure 1. The whole claim. Top: layer 1. Middle: the AD4M spec, layer 2. Bottom: implementations, layer 3.</div>
</div>

**What this document is.** A description, plus adapters. It is not a new runtime, and it does not ask for a Ceptr VM. Nothing changes in the AD4M executor.

**What it is not.** It is not finished and it is not proven. Some parts are built and tested (Section 7). Much of it is design. Every section of the specification (Section 8) carries a tag that says which:

| Tag | Meaning |
|---|---|
| <span class="tag bu">BUILT</span> | Code and tests exist. The section says where. |
| <span class="tag ad">ADAPTED</span> | It works through an adapter against a fake of AD4M, not against the real executor. |
| <span class="tag de">DESIGN</span> | No code. |

**Two running examples.** The first is for values that coexist. A neighbourhood shares a Place, a café. Alice created it and rates it 5. Bob rates it 2. Both ratings stay.

```
PLACE <place-1>
  NAME   "Café Luna"          by Alice, 09:00
  RATING 5                    by Alice, 10:00
  RATING 2                    by Bob,   10:05
```

The second is a Task. We use it only for flows (Section 5.2), where a group moves a thing through states.

**Words.** One page of words is enough to read the rest.

| Word | Meaning here |
|---|---|
| Tree | A node with a symbol, an optional value, and child nodes in order. |
| Symbol | The name of what a node means, for example `RATING`. |
| Anchor | A global name for a symbol, an author or an address. It is an IRI: `scheme:rest`, for example `did:key:z6Mk…`. |
| Statement | One node of a tree plus who said it, when, and a proof. |
| Pattern | A tree with gaps in it. It matches other trees. Ceptr calls it Semtrex. |
| Shape | The definition of a kind of thing: its properties, who may write them, how to read them. AD4M today: a subject class. |
| Instance | One thing that has a shape: this café, this task. |
| Receptor | Anything with an address that connects to carriers. Trees are patterns it identifies on a carrier; it can read one signal with several trees and learns new patterns. Ceptr's word, used here in this one sense. |
| Scope | A receptor that holds statements and runs the rules of a group. A perspective, a neighbourhood and a social organism are all scopes. |
| Perspective | A scope that is private to one agent. |
| Neighbourhood | A scope that is shared between peers. |
| Social organism | A neighbourhood that acts as an agent again. |
| Social DNA | The rules of a group: its shapes, flows and views. |
| Language | AD4M's word for a plug-in that stores or moves data. Here: a protocol. |


## 1 · Introduction

### 1.1 Two halves, one layer

As we understand its history, Ceptr planned two engines side by side. One was a **semantic engine**: semantic trees, Semtrex, protocols that describe themselves. The other was a **data-integrity engine**, which became Holochain: signed chains, validation, agent-centric sharing. How the two meet was never written down: what a tree means when its parts come from different agents, how a pattern asks who said what, how a group turns many statements into one shared result.

AD4M built an answer in practice: signed links, languages, shared perspectives, social DNA, and flows with a consensus rule. Each part has its own vocabulary. This document gives all of them one description, in trees, so that the description can also serve other implementations.

### 1.2 How we got here

*Nicolas's account, in the first person. Data wrote it up from his review notes of 12 Dec.*

I first heard about semantic trees from Art and Eric, about ten years ago. I began to understand Ceptr, but I never went deep into it, and I left it there. In my mind, semantic trees were low-level computing: a different kind of virtual machine.

Since then we built AD4M. It has very similar structures, but they are for social computation, and we built them pragmatically. We built first, and we tied the parts to things that exist, such as the semantic web and SPARQL.

Now I look at semantic trees again, and I see that AD4M overlaps Ceptr far more than I had seen. What this document adds to semantic trees may simply complete the idea. I cannot say that for sure. Art and Eric can.

So semantic trees become the backbone for describing the spanning layer. AD4M is already one implementation of it. Writing AD4M as trees makes it much cleaner, and it does not replace the implementation: a clean specification can connect to different implementations, and AD4M stays what it is.

In the mid to long term, a very fast tree VM for a clean and malleable implementation is a valuable idea. This document does not ask for it.

### 1.3 Design goals

1. **Sovereignty to coherence.** Agents own their data and their identity. Shared meaning comes from protocols between them.
2. **One grammar.** Data, definitions, interfaces, protocols and views use one tree grammar and one pattern language.
3. **Provenance everywhere.** Every part of every tree says who said it. A pattern can ask about author, time and proof level.
4. **Receptivity.** A scope can receive trees it does not yet understand. They are not rejected; it can ask for their definitions later.
5. **Implementation freedom.** Storage, sync and query engines are free. Two implementations must agree only at the boundary: the trees they exchange and what a pattern matches.
6. **Standards where they exist.** Global anchors are IRIs, content addresses are CIDs, and an edge statement is an RDF triple. No second runtime is needed next to an implementation's own engine.


## 2 · What you already know, and what changes

Both tables below use three layers. Here they are first.

<div class="fig">
<div class="sc home"><div class="st">3 · Implementations <span>each built its own way; all pass the same test vectors</span></div>
<div class="fl"><div class="bx">AD4M executor<small>links, SHACL, SPARQL</small></div><div class="bx">Moss<small>semtree bus</small></div><div class="bx">Reference scope<small>in memory</small></div><div class="bx">Interfaces<small>We, AI agents</small></div></div></div>
<div class="sc in" style="margin-top:6px"><div class="st">2 · The AD4M spec <span>everything that says scope, language, shape or flow</span></div>
<div class="fl"><div class="bx">Scopes and five signals<small>home scope, perspective, neighbourhood</small></div><div class="bx">Social DNA<small>shapes, flows, views</small></div><div class="bx">Languages<small>resolver, carrier, mount</small></div><div class="bx">Bootstrap set<small>and addresses</small></div></div></div>
<div class="ar" style="margin:3px 0"><small>▲ layer 2 fills the holes that layer 1 only names ▲</small></div>
<div class="sc"><div class="st">1 · Agent-centric semantic trees <span>generic; could go upstream to Ceptr</span></div>
<div class="fl"><div class="bx">Trees and patterns<small>symbols have global anchors</small></div><div class="bx">Statements<small>provenance, coverage</small></div><div class="bx">Content ids, signed bytes<small>levels, clauses</small></div><div class="bx">Three holes<small>identity, role, address</small></div></div></div>
<div class="cap">Figure 2. Three layers. Layer 1 does not know that AD4M exists. Layer 2 is the AD4M spec. Layer 3 is the code that people run.</div>
</div>

For Ceptr readers, layer 1 is the part to judge: it is a proposal for Ceptr itself. For AD4M readers, layer 2 is the part to judge: it must say what AD4M does, in other words. Layer 3 is where each side keeps its freedom.

### For readers who know Ceptr

| You know | We keep, unchanged | We add |
|---|---|---|
| **Semantic tree**: symbol, surface, children | The tree. Walks, paths and hashes work as before. | A *provenance* that hangs on a node and is not a child. A tree without it is still valid. |
| **Symbol** and `SemanticID` | Local numeric ids, as handles inside one program. | On the wire and in signed bytes a symbol has a global anchor, an IRI (Section 3.7). |
| **Semtrex** | The whole pattern language and its matcher. | A `{…}` clause after a node: who said it, at which level, when. |
| **Receptor** | The idea: a boundary that receives trees, matches them, and answers. | One definition for every size: anything with an address that connects to carriers and identifies trees on them as patterns, several trees on one signal, and learns new ones. A scope, a language and an agent are receptors (Section 4.3). |
| **Expectation** | "On a match, do something." | A live ASK is an expectation that an interface plants in a scope. |
| **Signals** between receptors | A signal is a tree. | Five standard signals that every scope understands. |
| **Protocol**: roles and steps of an exchange | The idea, and the word. | A language declares its protocol in patterns. |
| **Run tree**, reduced by the VM | Nothing is taken away from it. | A flow is a run tree that many agents fill and every peer reduces (Section 5.2). |
| **Compository** | The idea of a shared place for definitions. | We believe anchors plus languages are what it was meant to be (Section 3.8). A question to you. |
| **The Ceptr VM** | Nothing is taken away from it. | It is not required. Behaviour stays code in each implementation. |
| **Data engine** (designed) | | A *carrier*: a language that moves statements between peers, under a short contract. |

What we do not add to Ceptr: no cryptography (the library never signs and never verifies), no network, no storage.

### For readers who know AD4M

| You know | How it reads as trees |
|---|---|
| **Link**: source, predicate, target + author, timestamp, proof | An *edge statement*: one node under its parent, with provenance. Parent = source, symbol = predicate, value = target. |
| **Expression**: author, timestamp, data, proof | A *signed tree*: one provenance that covers a whole tree. |
| **Perspective** | A scope, private to one agent. The set of statements it holds is the graph. A tree is that graph read from one root. |
| **Neighbourhood** | A scope shared between peers: a scope plus a carrier. |
| **Agent**, DID | An author IRI, and a receptor: it has an address and connects to carriers. |
| **Direct message language** | The protocol that an agent declares for receiving trees. |
| **Language** | A protocol. An expression language is a *resolver*. A link language is a *carrier*. |
| **Subject class**, `SHACLShape` | A `SHAPE` tree. One subject is an *instance*. |
| **`SHACLFlow`** | A `FLOW` tree, with AD4M's own names. A run of it is a distributed run tree. |
| **We template** | A view: a tree with patterns in it. |
| **`modelQuery`, `subscribe`** | ASK, with an envelope for order and paging; LIVE. |
| **`mutate`** | EMIT with a batch. |
| **SPARQL, Prolog** | A named escape inside ASK. They stay; they are not the portable part. |
| **Capability token** | A grant: a signal kind plus a pattern. |

**What changes in the executor: nothing.** Links stay links. The store stays Oxigraph. Queries stay SPARQL underneath. This draft is a description, plus an adapter that sits on the client side and translates the five signals into calls that exist today. A native endpoint for the signals can come later, if the description proves useful. There are four places where today's client is weaker than the description; they are listed in Section 7.

**What changes for an app.** An app that speaks the five signals no longer needs to know which implementation is behind a scope. That is the "thin waist" James asked for, and it is the one adapter that We would need.

## 3 · Why agent-centric trees

### 3.1 Ceptr trusts its own VM. AD4M cannot.

In Ceptr, a tree lives inside one receptor, on one virtual machine. The VM built the tree, so the VM knows where every node came from. A symbol is a small number, and the number is enough, because the same VM gave it out.

AD4M shares meaning between agents the way the semantic web does. There is no one machine. Every agent holds a replica, and a tree that an agent looks at was put together from the statements of many agents.

<div class="fig">
<div class="fl">
<div class="sc"><div class="st">Ceptr <span>one receptor, one tree, one VM</span></div>
<div class="bx"><span class="tr">PLACE                symbol 17
  NAME   "Café…"     symbol 18
  RATING 5           symbol 19</span><small>The VM built every node. Nothing has to be said about who.</small></div></div>
<div class="sc in"><div class="st">AD4M <span>many replicas, merged</span></div>
<div class="fl"><div class="bx"><b class="t">Alice's node</b><span class="tr s">PLACE
  NAME   "Café…"
  RATING 5</span></div><div class="bx"><b class="t">Bob's node</b><span class="tr s">PLACE
  RATING 2</span></div><div class="bx r"><b class="t">Somebody</b><span class="tr s">PLACE
  RATING 1</span></div></div>
<div class="bx" style="margin-top:6px"><small>After the merge, one tree. Which part did who say? Does "rating" mean the same thing on both nodes?</small></div></div>
</div>
<div class="cap">Figure 3. In one VM, origin is known. After a merge, it must be written down.</div>
</div>

So three things that Ceptr could leave unsaid must be made explicit:

1. **Who said each part.** This is *provenance*.
2. **Global anchors.** A local number means nothing on another machine. Every symbol, author and address gets a global anchor, an IRI.
3. **Identity.** "Who is behind this author name, and is this their key?" Layer 1 cannot know that. It leaves a *hole* that a language fills.

### 3.2 Provenance: who said it

A tree says *what* is said. Provenance says *who* said it, *when*, and *with what proof*. Provenance hangs on a node. It is not a child of the node. Walks, paths, content identifiers and normal pattern matching do not see it.

<div class="fig">
<div class="fl mid">
<div class="bx" style="flex:1.1"><b class="t">The tree</b><span class="tr">PLACE &lt;place-1&gt;
  RATING 5          ◄───────</span></div>
<div class="bx b" style="flex:1.6"><b class="t">Provenance of that one node</b><span class="tr">AUTHOR   &lt;did:key:z6MkAlice&gt;
TIME     "2026-12-12T10:00:00.000Z"   <span class="mu">a claim</span>
COVERS   edge
COVERED  &lt;content identifier&gt;
?VIA     &lt;IRI of a host&gt;
?PROOF   ( key, signature, ?anchor )</span></div>
</div>
<div class="cap">Figure 4. A node with provenance is a <b>statement</b>.</div>
</div>

- `TIME` is a claim of the author. It is not a fact. Nothing in layer 1 checks a clock.
- `PROOF` is opaque to layer 1. The library never signs and never verifies.
- Provenance has no field for a perspective. Where a statement lives is not part of the statement.

**VIA: how a component that is not agent-centric takes part honestly.** Not everything in a real system signs as an agent. A hosting server passes on a presence message. A bridge brings in an issue from GitHub. Such a component cannot give a proof by the author. It can say who it is and from whom it got the data: it sets `VIA` to its own IRI. A statement with `VIA` and without `PROOF` has the level `hosted`. It reads "this host says that Alice sent it", which is weaker than "Alice said it", and a reader can see the difference.

**Bots need nothing here.** A bot is an agent. It has its own IRI and its own keys, and its statements carry its own IRI as `AUTHOR`. Provenance has no field for "on behalf of". Whose bot it is, is a separate statement that the agent language resolves (Section 6.7).

### 3.3 A statement or a signed tree: coverage

Whoever signs must say what the signature covers. There are two kinds, and they are AD4M's two kinds of signed data.

<div class="fig">
<div class="fl">
<div class="sc"><div class="st">COVERS edge <span>a statement · in AD4M: a link</span></div>
<div class="bx"><span class="tr">PLACE &lt;place-1&gt;
  <span class="al">RATING 5            ✍ Alice</span>
  <span class="bo">RATING 2            ✍ Bob</span></span><small>The author vouches for this one node: its symbol, its value, and its place under its parent. Not for children, not for siblings.</small></div></div>
<div class="sc in"><div class="st">COVERS tree <span>a signed tree · in AD4M: an expression</span></div>
<div class="bx"><span class="tr"><span class="al">COMMENT             ✍ Alice, tree
  TEXT "Good coffee"  covered
  REF  &lt;place-1&gt;      covered</span>
  <span class="bo">REACTION "+1"       ✍ Bob, own</span></span><small>The author vouches for the node and for every descendant that has no provenance of its own. Bob's node is a separate statement.</small></div></div>
</div>
<div class="cap">Figure 5. Two kinds of coverage. <code>edge</code> is the default.</div>
</div>

An edge statement is bound to the **identity of its parent** (the parent's symbol and value), not to its siblings and not to its position. That is why Bob can add `RATING 2` next to Alice's `RATING 5` and both stay valid.

### 3.4 The merge example

This is the case that made us change the design. Alice signs the place as a whole tree. Bob adds his rating as his own statement. Somebody else puts a node under Alice's place without signing anything.

<div class="fig">
<div class="fl">
<div class="bx"><b class="t">1 · Alice signs a tree</b><span class="tr"><span class="al">PLACE &lt;place-1&gt; ✍ Alice, tree
  NAME "Café Luna"
  RATING 5</span></span><small>The seal: COVERED = identifier of these three nodes.</small></div>
<div class="bx"><b class="t">2 · Bob adds a statement</b><span class="tr"><span class="bo">RATING 2        ✍ Bob, edge</span></span><small>Bound to the parent PLACE &lt;place-1&gt;.</small></div>
<div class="bx r"><b class="t">3 · An injected node</b><span class="tr"><span class="no">RATING 1        no provenance</span></span><small>Arrives with the merge. Nobody signed it.</small></div>
</div>
<div class="ar" style="margin:4px 0">▼ <small>merged in a replica</small></div>
<div class="fl">
<div class="bx r" style="flex:1"><b class="t">Wrong: "inherit from the nearest ancestor"</b><span class="tr s">PLACE &lt;place-1&gt;          Alice
  NAME   "Café Luna"       Alice
  RATING 5                 Alice
  RATING 2                 Bob
  <span class="no">RATING 1                 Alice  ✗</span></span><small>The injected node reads as said by Alice. She never saw it.</small></div>
<div class="bx g" style="flex:1"><b class="t">Right: coverage</b><span class="tr s">PLACE &lt;place-1&gt;          <span class="no">seal broken</span>
  NAME   "Café Luna"       nobody · unsigned
  RATING 5                 nobody · unsigned
  <span class="bo">RATING 2                 Bob · still valid</span>
  <span class="no">RATING 1                 nobody · unsigned</span></span><small>Nothing is forged. Take the injected node out and Alice's seal is intact again.</small></div>
</div>
<div class="cap">Figure 6. The merge example. The same case is a test in the fork (<code>test/provenance-coverage.test.ts</code>, "alice seals, bob states, mallory injects"), with other field names.</div>
</div>

Three rules give the right-hand result. Two implementations must agree on them.

1. A node without its own provenance inherits only from the nearest ancestor that has provenance, and only if that ancestor says `COVERS tree` **and its seal is intact**. An `edge` provenance never covers descendants.
2. A seal is **intact** when the stored `COVERED` value equals the identifier computed from the content now. Descendants with their own provenance are left out of that computation, so Bob's statement does not break Alice's seal.
3. **A broken claim vouches for nothing.** If the seal of a node is broken, a reader treats the node as having no author, no time, and level `unsigned`. The same holds for everything that would inherit through it.

Look at what happened on the right. Before the injection, Alice's seal was intact and Bob's statement stood next to it: Bob's node has its own provenance, so it is left out of what Alice signed. The injected node has no provenance of its own, so it changes the content under Alice's seal. The seal breaks, and by rule 3 everything that Alice covered reads as said by nobody. This is strict on purpose. An attacker can make a replica *doubt* a signed tree. An attacker cannot make it *say* something in Alice's name. The replica repairs the tree by dropping nodes that nobody vouches for; whether a carrier should do that at the door is a point for Section 6.3.

### 3.5 Levels: how much stands behind a node

<div class="fig">
<div class="fl mid">
<div class="bx r"><b class="t">unsigned</b>no provenance, or a broken seal</div>
<div class="ar">&lt;</div>
<div class="bx a"><b class="t">hosted</b>VIA without PROOF: a host says who sent it</div>
<div class="ar">&lt;</div>
<div class="bx b"><b class="t">signed</b>a PROOF is attached; nobody checked it here</div>
<div class="ar">&lt;</div>
<div class="bx g"><b class="t">verified</b>the caller checked the proof and says so</div>
</div>
<div class="cap">Figure 7. Four levels. The library gives the first three. <code>verified</code> only comes from the caller.</div>
</div>

The levels are how foreign data comes in without lying. Nothing is rejected for being weak. A pattern says how much it needs: `{level>=verified}` for a vote, nothing at all for a chat message.

### 3.6 Patterns can ask about provenance

Semtrex gets one addition: a `{…}` clause after a node. It tests the provenance in force for the node that it matches.

```
/PLACE/(.*, RATING{by:@MEMBER, level>=signed}, .*)
/PLACE{by:<creator>}/(NAME{by:^}, .*)
```

The first asks: has a member rated this place, with a proof? The second asks: was the name written by the one who created the place? The full list of clauses is in Section 8.8. Counting is not part of a pattern: "at least two different members" is done by collecting matches and counting distinct authors.


### 3.7 Symbols get global anchors

A symbol stays a symbol. Inside one program it is a small number, a handle, like a row number. Between agents the number means nothing. So every symbol gets a **global anchor**: an IRI that all agents can point at. Authors and addresses are IRIs too.

<div class="fig">
<div class="fl mid">
<div class="bx x"><b class="t">Inside one program</b><span class="tr">PLACE   17
NAME    18
RATING  19</span><small>Ceptr's SemanticID. Stays as it is.</small></div>
<div class="ar">⇄<small>symbol table</small></div>
<div class="bx b" style="flex:1.9"><b class="t">On the wire and in signed bytes</b><span class="tr">PLACE   &lt;https://schema.org/Place&gt;
NAME    &lt;https://schema.org/name&gt;
RATING  &lt;bafkrei…r4q:rating&gt;
Alice   &lt;did:key:z6MkAlice&gt;</span><small>Two anchors are the same if and only if their strings are equal.</small></div>
</div>
<div class="cap">Figure 8. Local numbers are handles. An IRI is the global anchor of a symbol.</div>
</div>

**What an IRI is.** An IRI has the form `scheme:rest`. The part before the first colon is the scheme. That is all.

| IRI | Scheme | Rest |
|---|---|---|
| `did:key:z6MkAlice` | `did` | `key:z6MkAlice` |
| `https://schema.org/name` | `https` | `//schema.org/name` |
| `neighbourhood:bafkrei…` | `neighbourhood` | `bafkrei…` |
| `literal:string:hello` | `literal` | `string:hello` |

The two slashes `//` are **not** part of what makes an IRI. They belong only to schemes that name a network host, such as `https`. A DID has no host and no slashes. An AD4M address has no host either. Section 6.5 uses this for the address format.

**Two kinds of anchor.** They do different jobs, and we need both.

<div class="fig">
<div class="fl">
<div class="sc"><div class="st">Named anchor <span>fixes the meaning, leaves the structure free</span></div>
<div class="bx"><span class="tr">&lt;https://schema.org/Place&gt;</span><small>A term of a vocabulary. Two scopes point at the same anchor and still build different trees under it. They agree on what they talk about. They need not agree on how it is built.</small></div></div>
<div class="sc in"><div class="st">Content-addressed anchor <span>pins the exact definition</span></div>
<div class="bx"><span class="tr">&lt;bafkrei…r4q:rating&gt;</span><small>The hash of a definition, or the address of a language. Whoever points at it gets exactly this definition. A new version has a new hash, so versions never collide.</small></div></div>
</div>
<div class="cap">Figure 9. Two kinds of global anchor. Both are IRIs. The example hash is invented.</div>
</div>

- A **named anchor** leaves room for different structures under one symbol. One scope reads a Place as a name and an address. Another reads it as a name and a pair of coordinates. Both mean "place". A pattern can match either.
- A **content-addressed anchor** is why many protocols can be mounted side by side. Each protocol and each version has its own hash. Two protocols that both say `rating` cannot be mixed up.

**How Ceptr ties a symbol to a structure.** We checked the code for this. In C (`def.c`), `_d_define_symbol(sem, structure, label, context)` builds a `SYMBOL_DEFINITION` with a label and one `SYMBOL_STRUCTURE`. In `ceptr-js` (`sem-table.ts`), a `SymbolDef` is `{ label, structure }`. A `SemanticID` is a context, a type and a number. So in Ceptr's code a symbol definition names exactly one structure, and the symbol is known by a number inside a context. In our words: a Ceptr symbol behaves like a content-addressed anchor that is local to one context. A named anchor is looser than that. Whether Ceptr wants the looser kind as well is a question for Eric and Art (Section 9).

**Semantic alternation.** This is Art Brock's and Eric Harris-Braun's term for how a Ceptr tree is built. Symbol and structure alternate level by level. A symbol names a structure, and the parts of that structure are symbols again. Ceptr's own example of a location shows it (`ceptr/spec/receptor_spec.h`):

```
latitude       = _r_define_symbol(r, FLOAT, "latitude");
longitude      = _r_define_symbol(r, FLOAT, "longitude");
latlong        = _r_define_structure(r, "latlong", 2, latitude, longitude);
house_location = _r_define_symbol(r, latlong, "house location");
```

The symbol *house location* names the structure *latlong*; its parts are the symbols *latitude* and *longitude*; each of them names the structure FLOAT. So a receptor can read what arrives in two ways: by its symbol (what it means) or by its structure (how it is built). The semantic web mostly does the first one only: an IRI names a meaning, and the structure under it is not part of the name. Agent-centric Semtrex matches both. *The exact wording of the term was not found in the `zippy/ceptr` repository; the phrase is from the call of 17 Dec, the example is from Ceptr's code.*

**Local aliases.** Nobody wants to write hashes. A scope's **symbol table** maps short local names to anchors. It works like a prefix in the semantic web when a vocabulary is brought in. It works for the content hashes of languages too:

```
SYMBOL_TABLE
  PLACE   <https://schema.org/Place>          a named anchor
  NAME    <https://schema.org/name>           a named anchor
  RATING  <bafkrei…r4q:rating>                a content-addressed anchor
  files   <bafybei…q4a>                       a language, by its hash
```

After this, `RATING` in a tree of this scope means the anchor on the right, and `files:photo-7` is an address in that language. Open: are aliases private to one agent or shared by the scope, and what happens when two mounted vocabularies want the same short name (Section 9).

**Equivalence is a statement.** "My `RATING` means the same as your `ratingValue`" is not a fact of the system. It is something an agent says, so it is a signed statement like any other:

```
RATING <bafkrei…r4q:rating>
  SAME_AS <https://schema.org/ratingValue>      said by Alice, signed
```

A scope may accept it or refuse it. So the mapping between vocabularies is agent-centric too. *The symbol `SAME_AS` is invented to show the form.*

**This is where trees meet the semantic web.** An edge statement with anchors is an RDF triple, and an AD4M link:

<div class="fig">
<div class="fl mid">
<div class="bx" style="flex:1.2"><b class="t">Edge statement</b><span class="tr">PLACE &lt;place-1&gt;
  <span class="bo">RATING 2        ✍ Bob</span></span></div>
<div class="ar">=</div>
<div class="bx b" style="flex:1.5"><b class="t">RDF triple</b><span class="tr">subject    &lt;place-1&gt;
predicate  &lt;…r4q:rating&gt;
object     2</span><small>provenance = a statement about the triple</small></div>
<div class="ar">=</div>
<div class="bx g" style="flex:1.5"><b class="t">AD4M link</b><span class="tr">source     &lt;place-1&gt;
predicate  &lt;…r4q:rating&gt;
target     literal 2</span><small>+ author, timestamp, proof</small></div>
</div>
<div class="cap">Figure 10. The graph is not lost. The graph is what is stored. A tree is the graph read from one root.</div>
</div>

### 3.8 This is the compository

An anchor inside a tree is also a **hole**: a resolver may fill it with the tree behind it. Resolving the anchor of a *symbol* gives the definition of that symbol. The resolver is a language (Section 6).

Put three things together:

1. **Agent-centric trees.** Every definition has an author and a proof.
2. **Global anchors.** Every definition has a name that all agents can point at, by meaning or by exact content.
3. **Languages.** Anybody can publish trees, and anybody can resolve them. There are many languages and no central one.

<div class="key">Anybody publishes definitions and protocols. Anybody pulls them in, under local names. There is no gatekeeper. We believe this is what the compository was meant to be.</div>

It also connects to the semantic web as it is. An ontology that exists today is a set of named anchors. A scope can point at it, give its terms short local names, and still build its own trees.

We say "we believe" on purpose. In Ceptr's C code the compository is a stub: `COMPOSITORY` and `DEV_COMPOSITORY` are declared as contexts in `base_defs`, and a call that would check a version "on the compository" is commented out in `accumulator.c`. We know the idea from documents and talks only. So this is a question to Eric and Art (Section 9, question 2).

### 3.9 Two perspectives on one value

In an agent-centric system nobody can overwrite what somebody else said. So several statements for one property, by different authors, **coexist**. Alice rates the café 5. Bob rates it 2. Neither is wrong, and neither is deleted. They are two perspectives on one value.

"Single-valued" therefore means: **one value per author**. If Alice rates the café again, the new rating takes the place of her first one. It does not touch Bob's.

What a reader sees as *the* rating is decided by a **reading rule** that the shape declares for the property.

<div class="fig">
<div class="fl mid">
<div class="bx" style="flex:1.3"><b class="t">In the scope</b><span class="tr">PLACE &lt;place-1&gt;     <span class="al">✍ Alice (creator)</span>
  <span class="al">NAME "Café Luna"  ✍ Alice 09:00</span>
  <span class="al">RATING 5          ✍ Alice 10:00</span>
  <span class="bo">RATING 2          ✍ Bob   10:05</span></span></div>
<div class="ar">▶<small>reading rule</small></div>
<div class="bx g" style="flex:1.7"><span class="tr">all        → 5 by Alice, 2 by Bob
mine       → 5 for Alice, 2 for Bob
creator    → 5          <span class="mu">the instance's author</span>
latest     → 2          <span class="mu">newest time wins</span>
agreement  → nothing    <span class="mu">no value has n voices</span></span></div>
</div>
<div class="cap">Figure 11. One set of statements, five ways to read it. The rule is part of the shape, so it is part of the social DNA.</div>
</div>

For a rating, `all` or `mine` is the natural rule: an app shows every member's rating, or it shows me my own. For the name of the café the shape says `creator`: the name is what Alice wrote, whoever else says another name.

A shape also says **who may write** a property, as a provenance clause (`WRITABLE_BY {by:@MEMBER}`). A statement by an author who may not write is ignored by every reading rule. It is not deleted; no peer can delete it for everybody. And a pattern can always go below the rule and ask for one voice: `RATING{by:$self}`.

### 3.10 Identity is a hole that a language fills

Layer 1 knows that a node has an `AUTHOR` and maybe a `PROOF`. It does not know what a key is. It names three holes and lets the caller fill them with three functions:

<div class="fig">
<div class="fl">
<div class="bx a"><b class="t">Identity</b><span class="tr">level(node) → level</span><small>Is the proof good? Only the caller can say <code>verified</code>. Built.</small></div>
<div class="bx a"><b class="t">Role</b><span class="tr">hasRole(author, role) → yes/no</span><small>Is this author a MEMBER? Asked by <code>{by:@MEMBER}</code>. Built.</small></div>
<div class="bx a"><b class="t">Address</b><span class="tr">resolve(iri) → a tree</span><small>What is behind this IRI? Design.</small></div>
</div>
<div class="ar" style="margin:4px 0">▲ <small>layer 2 fills them</small></div>
<div class="fl">
<div class="bx g"><b class="t">The agent language</b>resolves an author IRI to keys, at a point in the key history</div>
<div class="bx g"><b class="t">The social DNA</b>a role is a pattern that the scope runs (<code>FROM_ROLE</code>)</div>
<div class="bx g"><b class="t">Any language</b>the scheme of the IRI names the language that resolves it</div>
</div>
<div class="cap">Figure 12. Three holes in layer 1, and what fills them in AD4M.</div>
</div>

If a function is missing, the clause that needs it does not match. It does not raise an error. This is the test for layer 1: could Eric use it in Moss without knowing that AD4M exists? He would fill the three holes with Holochain agent keys, with whatever Moss calls a role, and with his own resolver.

## 4 · The one rule and the five signals

### 4.1 The one rule

<div class="key">A pattern inside a tree, run inside a scope, is replaced by what it matches there.</div>

<div class="fig">
<div class="fl mid">
<div class="bx a" style="flex:1.25"><b class="t">A tree with holes</b><span class="tr s">CARD
 TEXT  <span class="hole">/PLACE/NAME</span>
 STARS <span class="hole">/PLACE/(.*, RATING{by:$self}, .*)</span></span></div>
<div class="ar">▶<small>run in<br>a scope</small></div>
<div class="sc" style="flex:1.1"><div class="st">Scope <span>holds statements</span></div><div class="bx"><span class="tr s">PLACE &lt;place-1&gt;
 <span class="al">NAME   "Café Luna"  ✍ Alice</span>
 <span class="al">RATING 5            ✍ Alice</span>
 <span class="bo">RATING 2            ✍ Bob</span></span></div></div>
<div class="ar">▶</div>
<div class="bx g" style="flex:.7"><b class="t">The tree, filled</b><span class="tr s">CARD
 TEXT  <span class="fill">"Café Luna"</span>
 STARS <span class="fill">5</span></span><small>when Alice asks</small></div>
</div>
<div class="cap">Figure 13. The one rule. It is a reading aid for the whole spec, not a function in any code.</div>
</div>

Every part of AD4M that looks different is this rule in another place:

| Where the pattern stands | What replaces it |
|---|---|
| in an ASK | the answer |
| in a view | the content shown at that place |
| in a flow state's `requires` | yes or no: may the state be entered |
| in a `consensusRule` | the agents whose votes count |
| in a flow run | the statements that fill its open slots (Section 5.2) |
| an address in an instance | the tree behind the address (an address is the smallest pattern: it matches exactly one tree) |

### 4.2 Five signals between an interface and a scope

An interface (an app, an AI agent) reaches a scope with five signals. Every signal is a tree. Every answer is a tree.

<div class="fig">
<div class="fl mid">
<div class="bx v"><b class="t">Interface</b>We<br>an AI agent<br>a test runner</div>
<div class="bx" style="flex:0 0 auto;border:none;background:none"><span class="tr s"><b>ASK</b>       pattern + envelope ──────▶ matches <span class="mu">(again on change)</span>
<b>EMIT</b>      a tree, said by me ──────▶ receipt
<b>DESCRIBE</b>  ─────────────────────────▶ social DNA, capabilities
<b>SIGNAL</b>    a short-lived tree ──────▶ <span class="mu">to the peers, not stored</span>
<b>RESOLVE</b>   an address ──────────────▶ the tree behind it
                                    <span class="mu">any of them: or a REFUSAL</span></span></div>
<div class="sc"><div class="st">Scope</div><div class="bx">statements<br>social DNA<br>a carrier</div></div>
</div>
<div class="cap">Figure 14. The standard protocol that every scope speaks.</div>
</div>

One ASK and its answer, on the Place example:

```
ASK                                     MATCHES
  PATTERN  /PLACE/(.*, <r: RATING>,       HANDLE <h-1>
                   .*)                    TOTAL  1
  ENVELOPE                                MATCH
    ORDER ( KEY created,                    INSTANCE <place-1>
            DIRECTION descending )          SHAPE  "Place"
    LIMIT 20                                …captures, each a tree
    COUNT                                    with author and time…
  LIVE
```

| Signal | What it says |
|---|---|
| **ASK** | "Match this pattern in your scope. Shape the answer with this envelope (order, limit, offset, count). Tell me again when the answer changes." |
| **EMIT** | "Here is a tree, said by me: a new instance, a change, a batch, a move in a flow, or a tree that a receptor declared." |
| **DESCRIBE** | "Which social DNA do you run, what can you do, and what may I do here?" |
| **SIGNAL** | "Pass this short-lived tree to the peers of this scope. Do not store it." Presence and the setup of a call. |
| **RESOLVE** | "Give me the tree behind this address", or "store this tree and give me its address". Files and pictures. |

Three properties matter more than the list:

- **All or refuse.** A scope either runs the whole signal or answers with a `REFUSAL` that names the part it did not run. It never drops a part silently. So a weak scope can be honest, and an interface can adapt.
- **An interface never writes single edges.** It emits an instance, a change or a declared tree. The scope turns it into statements by the emitting agent.
- **Describe first.** An interface reads the description before anything else. Then a refusal is never a surprise.

### 4.3 One box at three sizes

<span class="tag de">DESIGN</span> · this section is a reading of AD4M, and one part of it is open.

**One definition.** A **receptor** is anything with an address that connects to carriers. A tree is a pattern that the receptor identifies on a carrier. It can read the same signal with several trees, and it learns new patterns from what arrives. A receptor is defined by the carriers it accepts, not by a list of trees: trees are one pattern on a carrier. (Art Brock, 17 Dec: "for us a receptor defines what carriers it accepts. Not what trees.")

**A scope is a receptor** that holds statements and runs social DNA. AD4M has three names for it. From the inside all three are the same thing:

- a **perspective** is a scope that is private to one agent;
- a **neighbourhood** is a scope that is shared between peers;
- a **social organism** is a neighbourhood that acts as an agent again.

**An agent is a receptor too.** It has an address, its DID. Its public scope answers DESCRIBE with the carriers it is connected to and the patterns it matches now. So an agent, a neighbourhood and a social organism look the same from the outside:

<div class="fig">
<div class="fl" style="align-items:flex-end">
<div class="sc home" style="flex:.8"><div class="st">Agent <span>did:key:…</span></div>
<div class="bx"><small>public scope: profile, keys, its carriers, what it matches now</small></div>
<div class="bx x" style="margin-top:5px;text-align:center"><span class="tr s">ASK · EMIT · DESCRIBE
SIGNAL · RESOLVE</span></div></div>
<div class="sc" style="flex:1.15"><div class="st">Neighbourhood <span>neighbourhood:…</span></div>
<div class="fl"><div class="bx a">Alice</div><div class="bx a">Bob</div><div class="bx a">Carol</div></div>
<div class="bx" style="margin-top:5px"><small>shared statements, social DNA, a carrier</small></div>
<div class="bx x" style="margin-top:5px;text-align:center"><span class="tr s">ASK · EMIT · DESCRIBE · SIGNAL · RESOLVE</span></div></div>
<div class="sc pub" style="flex:1.5"><div class="st">Social organism <span>a neighbourhood with an agent address</span></div>
<div class="fl"><div class="bx b" style="flex:1.6">neighbourhoods<small>each with its own members</small></div><div class="bx a">agents</div></div>
<div class="bx" style="margin-top:5px"><small>its members can be agents or other social organisms; outside, it is one agent among others</small></div>
<div class="bx x" style="margin-top:5px;text-align:center"><span class="tr s">ASK · EMIT · DESCRIBE · SIGNAL · RESOLVE</span></div></div>
</div>
<div class="cap">Figure 15. The same box at three sizes. Each has an address and the five signals on its edge. This is where stacking comes from.</div>
</div>

Because a social organism is an agent again, it can be a member of another neighbourhood. Wholes become parts. Ceptr readers: receptors that contain receptors, here between peers.

<div class="warn"><b>Open point.</b> What makes a neighbourhood an agent? Somebody must sign for the group. The natural answer is a flow with a consensus rule: a statement by the group is a tree that enough members accepted (Section 5.2). How such a statement is proven to an outsider is not designed, and nothing of it is built.</div>

**Receptivity and learning.** A receptor connects to a carrier, and on that carrier it identifies trees. The same content on a carrier can be read with several trees. When you listen to speech you hear the words, but also the pacing, the emotion and the tone. The Whitespace programming language hides a program in the spaces and tabs of another text. A receptor matches what arrives against its current patterns. What it cannot match yet, it can keep, ignore, or learn from. Trees are homoiconic: a tree can carry a symbol, a STRUCTURE, a Semtrex pattern or a whole protocol. So a received tree can teach a receptor to match more. Ceptr readers: this is receptivity in Art Brock's sense: a receptor can receive patterns it does not know yet and match them against its pattern-matching capacities.

```
one message on the carrier of <neighbourhood:café-club>, by Alice:
  "Open mon 08:00-18:00 ☺"

read with tree 1:   /TEXT                                    →  matched
read with tree 2:   /OPENING-HOURS/(DAY,FROM,TO)             →  DAY "mon", FROM "08:00", TO "18:00"
read with tree 3:   /MOOD                                    →  no pattern yet
```

The scope reads the same signal as text and as opening hours. It has no pattern for the mood yet. A receptor can also learn a new pattern from a tree:

```
EMIT at <neighbourhood:café-club>   by Alice
  PROTOCOL
    STRUCTURE ( NAME OPENING-HOURS, PARTS ( DAY, FROM, TO ) )
    SEMTREX   /OPENING-HOURS/(DAY,FROM,TO)

after it learned this:
EMIT ( OPENING-HOURS ( DAY "mon", FROM "08:00", TO "18:00" ) )   →  matched
```

Before, the scope had no pattern for OPENING-HOURS. After it learned the protocol, it identifies trees of that kind on its carrier, and its DESCRIBE lists them next to the carriers it is connected to.

Learning is gated. It is the receptor's choice, never the sender's. The receptor judges the tree by its provenance and level (who signed it, and is it a statement, a pattern or a protocol) and by its policy (social DNA, for example a flow that members must accept). So DESCRIBE reports what a receptor matches **now**, not a fixed contract. A `not-supported` refusal says the same: "I do not match this now". It does not define the receptor.

**Where the scopes of one agent are.** The same five signals work in each of them.

<div class="fig">
<div class="fl">
<div class="sc home" style="flex:.9"><div class="st">Home scope of Alice <span>on her node</span></div>
<div class="bx"><span class="tr">ME        who I am, my keys
SESSION   none | locked | ready
PERSPECTIVE  …one entry each…
GRANT     what I allowed</span></div></div>
<div class="sc" style="flex:1.5"><div class="st">Perspective <span>private</span> / Neighbourhood <span>shared</span></div>
<div class="fl"><div class="bx">instances<br>votes, proposals<br>the social DNA itself</div>
<div class="sc in"><div class="st">A mounted language <span>a scope inside a scope</span></div><div class="bx">its own instances<small>same signals, one level down</small></div></div></div></div>
<div class="sc pub" style="flex:.8"><div class="st">Public scope of Bob</div><div class="bx">profile<br>key history<br>his carriers, what he matches now<small>anybody may ASK</small></div></div>
</div>
<div class="cap">Figure 16. The scopes one agent meets, and a scope inside a scope.</div>
</div>

| Scope | What lives there | In AD4M today |
|---|---|---|
| **Home scope** (one per agent, on its node) | who I am, my session, the list of my perspectives, my grants | `agent`, `runtime`, the list of perspectives |
| **Perspective** (private) or **neighbourhood** (shared) | instances, flows, votes, the social DNA itself | a perspective; shared: a neighbourhood |
| **Public scope of an agent** | profile, key history, the protocol for direct messages | the agent's public perspective; the direct message language |

### 4.4 The home scope: why identity needs no signal of its own

Before writing an interface we counted what the real app uses. The We connector calls 88 distinct methods of the AD4M client. We sorted its 48 capabilities into three piles: 20 fit "ask, write, describe", 21 need something else, and 7 are out of range for an interface. So more than half of the surface is not data. It is identity, the list of perspectives, presence, files. An interface with only "query" and "write" lets a view run, and does not let the app start.

The first design gave "who am I" and "which perspectives do I have" a signal each. That is not needed. They are things you ASK and EMIT in the home scope:

```
ASK  ( PATTERN /ME )                      who am I: author IRI, keys
ASK  ( PATTERN /SESSION, LIVE )           none | locked | ready
ASK  ( PATTERN /PERSPECTIVE, LIVE )       my perspectives, each an address
EMIT ( CREATE  ( PERSPECTIVE … ) )
EMIT ( PUBLISH ( PERSPECTIVE <address> ) )     it becomes a neighbourhood
EMIT ( JOIN    ( URI <neighbourhood address> ) )
EMIT ( LEAVE   ( NEIGHBOURHOOD <address> ) )
```

"Who is Bob" is an ASK in Bob's public scope: `ASK ( PATTERN /PROFILE )`.

Sign-in stays with the host. Before the node is unlocked there is no home scope to ask. The launcher or the browser extension does that, as today.


### 4.5 One round trip, end to end

Bob opens the list of places in We and rates the café 2. Alice's list changes. Everything that happens is one of the five signals, a statement, or the one rule.

<div class="fig">
<div class="fl">
<div class="bx v"><b class="t">1 · Alice's We asks, live</b><span class="tr">ASK
  PATTERN /PLACE/(.*,
    &lt;r: RATING&gt;, .*)
  LIVE</span><small>The view's pattern, handed to the scope. Answer: 5, by Alice. Handle h-1.</small></div>
<div class="bx v"><b class="t">2 · Bob's We emits</b><span class="tr">EMIT
  UPDATE
    INSTANCE &lt;place-1&gt;
    SET ( RATING 2 )</span><small>Not an edge. A change to an instance.</small></div>
<div class="bx b"><b class="t">3 · Bob's scope</b><span class="tr"><span class="bo">RATING 2
  ✍ Bob, edge, 10:05</span></span><small>Checks the shape: may Bob write a rating? Makes one statement, signed by Bob. Answers RECEIPT.</small></div>
</div>
<div class="fl" style="margin-top:6px">
<div class="bx g"><b class="t">4 · The carrier</b>moves Bob's statement to Alice's replica<small>unchanged, byte for byte; it cannot forge it</small></div>
<div class="bx b"><b class="t">5 · Alice's scope</b>checks the seal and the proof: level <code>verified</code><small>Both ratings are now in the set. Reading rule <code>all</code>: both.</small></div>
<div class="bx v"><b class="t">6 · Alice's We</b><span class="tr">MATCHES
  HANDLE &lt;h-1&gt;
  MATCH ( r: RATING 5 ✍ Alice
          r: RATING 2 ✍ Bob )</span><small>The live answer changed, so it is sent again. The view shows both.</small></div>
</div>
<div class="cap">Figure 17. Six steps, no special case. Steps 1 to 3 and 6 run in the reference scope, where the agents share one store in one process. Steps 4 and 5 are design.</div>
</div>

Three things are worth seeing here. Alice's rating is still in the scope: step 5 did not overwrite it. The interface never saw a link, a signature or a carrier. And an AI agent would send the same two signals as We does.

## 5 · Social DNA as trees

```
SOCIAL_DNA  =  ( SYMBOL_TABLE, *SHAPE, *FLOW, *VIEW )
```

Social DNA is the set of rules that a group runs in a scope. It is itself made of trees in that scope. So it has authors, it can be asked with a pattern, and it is installed with EMIT. A group changes its rules the same way it changes its data.

<div class="fig">
<div class="fl">
<div class="bx b"><b class="t">SHAPE</b>what a kind of instance looks like<small>AD4M: <code>SHACLShape</code>, a subject class</small><small>the pattern in it: who may write, how to read</small></div>
<div class="bx a"><b class="t">FLOW</b>a state machine that the group runs over instances<small>AD4M: <code>SHACLFlow</code></small><small>the patterns in it: guards, and who counts</small></div>
<div class="bx g"><b class="t">VIEW</b>how instances are shown<small>AD4M: a We template (outside the executor)</small><small>the patterns in it: what appears where</small></div>
</div>
<div class="cap">Figure 18. Three kinds of tree with patterns in them. The one rule runs all three.</div>
</div>

### 5.1 A shape

```
SHAPE
  NAME "Place"
  CLASS "place://Place"
  PROPERTY ( NAME "name",    TYPE string, REQUIRED,
             READ creator,   WRITABLE_BY {by:^},
             PREDICATE "place://name" )
  PROPERTY ( NAME "rating",  TYPE integer,
             READ all,       WRITABLE_BY {by:@MEMBER} )
  PROPERTY ( NAME "picture", TYPE address, RESOLVE_VIA <language> )
  RELATION ( NAME "comments", SHAPE "Comment", MANY )
  INTERPRETATION_HINT "A place that members of the group know."
```

**IRI bindings.** A scope mints a class IRI and a predicate IRI for every name when the def says nothing (a `spec://` URI from the name is the reference rule). Two optional children bind them instead: `CLASS <iri>` on the SHAPE sets the instance's class IRI; `PREDICATE <iri>` on a PROPERTY or RELATION sets the statement's predicate. DESCRIBE returns whatever the scope holds, so a def round-trips with its bindings — an adapter that maps shapes onto an existing vocabulary (AD4M's SHACL classes, an app's own URIs) needs exactly this.

A RELATION without `SHAPE` is untyped: its members may be instances of any shape.

**Ordered relations.** `ORDERED` on a `MANY` RELATION says its member list is a sequence somebody chose (the blocks of a post, a kanban column). A scope then reads the members back in the order they were last written: a `SET` of the whole list (`REMOVE` the relation, then `ADD` the members in one EMIT) sets the order, and a later `ADD` appends at the end. Without `ORDERED`, member order is the order of the statements' times, and members written in one EMIT have no defined order between them. `ORDERED` on a relation without `MANY` is `REFUSAL invalid`.

An **instance** of this shape is a tree. Its root symbol is the shape's symbol (`PLACE`). Its root value is the instance's address. Its children are the field statements. A scope checks every EMIT against the shape. An unknown shape, an unknown field or a missing required field is a `REFUSAL invalid`.

Read the two properties with Section 3.9 in mind. The name is read by `creator` and only the creator may write it (`{by:^}`: the same author as the parent node). The rating is read by `all` and any member may write one. In the running example the café therefore shows the name by Alice and two ratings, 5 by Alice and 2 by Bob. An app that wants only my own rating asks with `mine`, or with `RATING{by:$self}`.

**The instance rule.** An instance's statements can have different authors. Apps still need one author and two times per instance:

- **author** of an instance = the author of its root statement, the one that created it;
- **created** = the time of that statement;
- **updated** = the latest time of any statement in the tree.

In the running example: author Alice, created 09:00, updated 10:05. The AD4M executor folds a subject by the same rule today.

### 5.2 A flow is a distributed run tree

**AD4M has flows today.** They are built in the executor: a `SHACLFlow` definition, proposals, accepts and rejects as signed links, and a state that is computed from those links. This section says what they are in trees.

For flows the running example is a **Task**. A group moves it through states. The names below are AD4M's own (`states`, `transitions`, `actionName`, `requires`, `consensusRule`, `actions`), written in upper case in tree notation.

<div class="fig">
<div class="fl mid">
<div class="bx"><b class="t">todo</b><small>value 0</small></div>
<div class="ar">▶<small>start</small></div>
<div class="bx"><b class="t">in progress</b><small>value 0.5</small></div>
<div class="ar">▶<small>submit</small></div>
<div class="bx a"><b class="t">review</b><small>value 0.8</small><small>requires: the task has a PR</small></div>
<div class="ar">▶<small>approve</small></div>
<div class="bx g"><b class="t">done</b><small>value 1.0</small><small>consensus: 2 members accept</small></div>
</div>
<div class="cap">Figure 19. The flow "Delivery". A guard and a consensus rule are patterns.</div>
</div>

```
FLOW
  NAME "Delivery"
  INPUT_TYPES ( "Task" )
  STATE ( NAME "todo",        VALUE 0 )
  STATE ( NAME "in progress", VALUE 0.5 )
  STATE ( NAME "review",      VALUE 0.8,
          REQUIRES /TASK/(.*, PR, .*) )
  STATE ( NAME "done",        VALUE 1.0,
          CONSENSUS_RULE ( N 2, FROM_ROLE /MEMBER/(<did: AGENT>) ) )
  TRANSITION ( ACTION_NAME "start",
               FROM_STATE "todo",        TO_STATE "in progress" )
  TRANSITION ( ACTION_NAME "submit",
               FROM_STATE "in progress", TO_STATE "review" )
  TRANSITION ( ACTION_NAME "approve",
               FROM_STATE "review",      TO_STATE "done",
               ACTIONS ( … ) )
```

Moving a task is three EMITs, and the state is an ASK:

```
EMIT ( PROPOSE ( RUN <run-1>, TO_STATE "done", ?RATIONALE "…" ) )
EMIT ( ACCEPT  ( PROPOSAL <p-1> ) )            by Alice
EMIT ( ACCEPT  ( PROPOSAL <p-1> ) )            by Bob
ASK  ( PATTERN /RUN/(FLOW="Delivery", <state: STATE>, .*) )
```

Each ACCEPT is a statement by its author. The rule `N 2` is a count of distinct authors over those statements. After Bob's accept the run is in "done". **Nobody "set" the state. It follows from what was said.**

**The order rule.** A peer computes the state by a walk. It starts at the first state. Out of each state it takes the transition whose `CONSENSUS_RULE` was met **earliest**. The time of an accept is the time its author gave it, and a transition is met at the time of the n-th distinct author. The order in which proposals were made does not count. So when a transition has already been taken, a late accept on an older proposal for another transition does not move the run. When Bob takes back the accept that met the rule, the walk no longer takes that transition, and the run moves back. The AD4M executor uses this rule (`flow_instance/fold/mod.rs`); Section 8.18 gives the details.

**This is a run tree.** In Ceptr, a process is a tree, and the VM reduces a *run tree* step by step until a result is left. A flow is the same thing, spread over agents:

<div class="fig">
<div class="fl mid">
<div class="bx a" style="flex:1.15"><b class="t">1 · The definition is the tree</b><span class="tr s">RUN &lt;run-1&gt;   FLOW "Delivery"
  INSTANCE &lt;task-1&gt;
  PROPOSAL  <span class="hole">who? to which state?</span>
    ACCEPT  <span class="hole">member 1</span>
    ACCEPT  <span class="hole">member 2</span></span><small>The flow says which slots are open.</small></div>
<div class="ar">▶<small>agents<br>fill slots</small></div>
<div class="bx" style="flex:1.15"><b class="t">2 · A run is the tree, filled</b><span class="tr s">RUN &lt;run-1&gt;   FLOW "Delivery"
  INSTANCE &lt;task-1&gt;
  PROPOSAL  <span class="fill">"done"   ✍ Carol</span>
    ACCEPT  <span class="fill">✍ Alice</span>
    ACCEPT  <span class="fill">✍ Bob</span></span><small>Each slot is filled by a signed statement.</small></div>
<div class="ar">▶<small>each peer<br>reduces</small></div>
<div class="bx g" style="flex:.6"><b class="t">3 · The state is the result</b><span class="tr s">STATE "done"</span><small>Computed, never stored.</small></div>
</div>
<div class="cap">Figure 20. A flow is a distributed run tree. The layout of the RUN tree is drawn to show the idea; the built form is in the test vectors.</div>
</div>

- The **definition** is the tree.
- A **run** is that tree with its open slots filled by statements from several agents.
- The **state** is the result of reducing it.
- Ceptr reduces a run tree inside one machine. Here no machine owns the run. Each peer reduces what many agents filled in, and peers that hold the same statements get the same state.

For Art and Eric: this is also where we think a flow is a Ceptr protocol. It has roles (`FROM_ROLE`), steps (`TRANSITION`), and expectations on what must be said before a step counts (`REQUIRES`, `CONSENSUS_RULE`). What AD4M adds is that every step is a signed statement, and that the count is over distinct authors.

**Actions.** A transition can carry `ACTIONS`: writes that happen when the move happens. They belong in the spec. In AD4M today, `FlowTransition.actions` is stored and parsed. As far as a text search of the executor showed, nothing runs them yet. The reference scope reads them and does not run them either. The form of an action tree is open; the simplest proposal is that an action has the form of an EMIT operation (`UPDATE`, `CREATE`).

What actions are for:

1. **A flow can describe a simple operation.** Not every flow is a long process. "Like this post" or "close this task" is a flow with one step, or with no states at all, and its actions are the writes. AD4M's `SHACLFlow` has this case in its types today ("actions-as-flows"; a Like flow that completes on the first author).
2. **An interface can ask "what can I do here now?"** The answer is the set of transitions that are open to me from the current state. An interface builds its buttons from the answer, and an AI agent gets its tools from it:

```
ASK ( PATTERN /RUN/(.*, <t: OPEN_TRANSITION>, .*) )
→ MATCH ( t: OPEN_TRANSITION ( ACTION_NAME "approve", TO_STATE "done" ) )
```

*The symbol `OPEN_TRANSITION` is invented to show the form.* AD4M has this today as an agent tool, `flow_actions`: it returns the transitions whose `fromState` is the current state.

A reading rule and a flow are two different things. A group that wants agreement on a plain value uses `READ agreement` on a property (Section 3.9). A group that wants steps, guards and proposals uses a flow.

### 5.3 A view

A view is a tree with patterns in it. Where a pattern stands, the matches appear.

```
VIEW
  NAME "Places"
  LIST
    EACH /PLACE
      CARD ( TEXT <NAME>, STARS <RATING> )
```

A view is not rendered by the scope. An **adapter** compiles the view tree to a concrete user interface, for example to the templates of We. Another adapter can compile the same tree for a Moss tool. The node names above (`LIST`, `EACH`, `CARD`) are placeholders. The format is James's ground, and it is open on purpose.

## 6 · Languages are protocols

In AD4M, a language is a plug-in. Today its interface is a fixed list of functions (`ad4m-lang.wit`). This section says the same thing with trees, and the result is a thing Ceptr already has a word for.

### 6.1 A language describes what it matches now

A language is a receptor, and it is also a carrier that other receptors connect to (Section 6.2). It answers with trees. It describes, in Semtrex, which trees it matches now on what arrives and what it answers. This is its current capability, not a fixed contract: the language can learn more (Section 4.3). DESCRIBE returns that description:

```
DESCRIBE → DESCRIPTION
  PROTOCOL
    IMPORT <address of another protocol or symbol table>
    INTERACTION
      NAME     "pin"
      ACCEPTS  /PIN/(ADDRESS, ?DAYS)
      ANSWERS  /RECEIPT | /REFUSAL
    INTERACTION
      NAME     "invite"
      ACCEPTS  /INVITE/(AGENT, ?ROLE)
      ANSWERS  /RECEIPT | /REFUSAL
```

<div class="fig">
<div class="fl mid">
<div class="bx v" style="flex:.8"><b class="t">Interface</b><span class="tr s">EMIT
  PIN
    ADDRESS &lt;file-7&gt;
    DAYS 30</span></div>
<div class="ar">▶</div>
<div class="sc" style="flex:2.2"><div class="st">A language <span>= a receptor with a declared protocol</span></div>
<div class="fl"><div class="bx a" style="flex:1.3"><b class="t">ACCEPTS</b><span class="tr s">/PIN/(ADDRESS, ?DAYS)</span><small>the tree matches: taken</small><small>no declared pattern matches: REFUSAL invalid</small></div><div class="bx x"><b class="t">behaviour</b>code, as today<small>no tree VM</small></div></div></div>
<div class="ar">▶</div>
<div class="bx g" style="flex:.6"><b class="t">ANSWERS</b><span class="tr s">RECEIPT</span></div>
</div>
<div class="cap">Figure 21. An interaction is an EMIT of a declared tree. The <code>PIN</code> and <code>INVITE</code> trees are invented to show the form.</div>
</div>

- **There is no CALL verb.** A language that wants a new action declares a new tree.
- **This is a Ceptr protocol.** "On a tree that matches this pattern, answer with a tree of that form" is an expectation. A list of them, with names, is a protocol definition.
- **The five signals are the standard protocol** that every scope speaks. A language adds its own trees on top.
- **Languages import trees by address.** A protocol does not have to define every symbol itself. `IMPORT` names another protocol, a symbol table or a shape by its address, and the resolver brings it in. So a file language and a picture language can share one `PIN` tree, and a neighbourhood can say "we speak the task protocol at this address". Ceptr readers will know this as one protocol including another. *The node name `IMPORT` is my choice; the decision of 12 Dec says only that languages import other trees.*
- **Forms and tools come for free.** A form in a user interface, or a tool for an AI agent, can be generated from an `ACCEPTS` pattern.
- **No Ceptr VM is required.** Trees are the language of the spec. The behaviour of a language stays code.

### 6.2 Two roles: resolver and carrier

<div class="fig">
<div class="fl">
<div class="sc"><div class="st">Resolver <span>address → tree</span></div>
<div class="fl mid"><div class="bx" style="flex:.8"><span class="tr s">&lt;bafy…:photo-7&gt;</span></div><div class="ar">▶</div><div class="bx g" style="flex:1.2"><span class="tr s">PICTURE  ✍ Alice, tree
  WIDTH  800
  BYTES  …</span></div></div>
<div class="bx" style="margin-top:6px"><small>Expression languages: files, pictures, notes. The agent language: an author IRI → keys and profile. Answers RESOLVE.</small></div></div>
<div class="sc in"><div class="st">Carrier <span>moves statements between peers</span></div>
<div class="fl mid"><div class="bx"><b class="t">Alice's replica</b></div><div class="ar">⇄<small>statements, signals</small></div><div class="bx"><b class="t">Bob's replica</b></div></div>
<div class="bx" style="margin-top:6px"><small>The link language of a neighbourhood. It cannot forge: statements are signed and every receiver checks the seal. It can hold back, delay, repeat or reorder.</small></div></div>
</div>
<div class="cap">Figure 22. The two roles a language can play. One language may play both.</div>
</div>

### 6.3 The carrier contract

The spec states a contract for a carrier, not a mechanism. How a carrier reaches it (gossip, a CRDT, a server) is its own business.

1. **Unchanged.** A carrier delivers a statement with its provenance and its covered content byte for byte, or not at all.
2. **Arrives in the end.** If two peers stay connected to the scope, every statement that one of them emitted reaches the other at some time.
3. **A set, not a sequence.** The state of a scope is the *set* of statements that have arrived. A scope gives the same answer to an ASK for the same set, in whatever order the statements arrived. This is why reading rules use claimed time and a tie-break, not order of arrival.
4. **Twice is once.** Delivering the same statement twice changes nothing.
5. **Signals are best effort.** A SIGNAL may be lost. It is never stored and never repeated later.
6. **Sync state is askable.** The carrier keeps a `/SYNC_STATE` tree in the scope, so an interface can ASK it live.

A carrier that is a plain server fits here too. It is not agent-centric, and it does not have to pretend: what it passes on without a proof arrives with `VIA` and the level `hosted`.

### 6.4 Mount: a scope inside a scope

A language that answers DESCRIBE, ASK and EMIT **is a scope**. To *mount* it is to put that scope inside a perspective. It is the picture of Figure 16, one level down.

```
SHAPE
  NAME "Invoice"
  STORED_BY <language address>
  PROPERTY ( NAME "amount", TYPE string )
```

`STORED_BY` says: instances of this shape live in that language. An ASK for `/INVOICE` in the perspective is passed to the language. An `EMIT CREATE ( SHAPE "Invoice", … )` is passed to it as a tree, and it answers with a RECEIPT or a REFUSAL. For the interface nothing changes. Mounting exists in AD4M pull requests under review (#1913 to #1915). Their code was not read for this draft.

### 6.5 Addresses

An address names a tree and says which language can resolve it. An address is an IRI, so it has the form `scheme:rest` (Section 3.7), and **the scheme names the language**:

<div class="fig">
<div class="fl mid" style="justify-content:center">
<div class="bx b" style="flex:0 0 auto;text-align:center"><span class="tr" style="font-size:11pt">&lt;language&gt;</span><small>names the language that can resolve it</small></div>
<div class="ar" style="font-size:16pt">:</div>
<div class="bx g" style="flex:0 0 auto;text-align:center"><span class="tr" style="font-size:11pt">&lt;rest&gt;</span><small>understood only by that language</small></div>
</div>
<div class="fl" style="margin-top:6px">
<div class="bx"><span class="tr">did:key:z6MkAlice</span><small>well-known name <code>did</code>: the agent language</small></div>
<div class="bx"><span class="tr">neighbourhood:bafkrei…</span><small>well-known name: the neighbourhood language</small></div>
<div class="bx"><span class="tr">literal:string:hello</span><small>well-known name: the value is in the address</small></div>
<div class="bx"><span class="tr">bafybei…q4a:photo-7</span><small>the CIDv1 of a language's code, in base32</small></div>
</div>
<div class="cap">Figure 23. An address has the same form as a DID. No slashes.</div>
</div>

- The scheme is one of two things. It is a **well-known name** that every implementation has built in, such as `did`, `neighbourhood`, `literal`. Or it is the **content identifier of the language's code**: a CIDv1 in base32. Base32 is lower-case and a CIDv1 in base32 starts with the letter `b`. So it is a legal scheme: a scheme must start with a letter and may hold letters, digits, `+`, `-` and `.`.
- There is no `//`. The two slashes belong to schemes with a network host. A language address has no host.
- **Today's AD4M form `<hash>://<rest>` is accepted as an older spelling.** An implementation reads it and treats `<hash>` as the language. It writes the new form.
- Two addresses are the same when their strings are equal. A neighbourhood's own address has this form too: `neighbourhood:<rest>`.

<div class="warn"><b>Open point.</b> Today's AD4M language hashes are base58 (they start with <code>Qm…</code>). Base58 is case-sensitive, and a scheme is not: <code>QmAbC</code> and <code>qmabc</code> are the same scheme. So a base58 hash cannot be a scheme, and existing addresses need a migration: a rule that maps each old <code>Qm…://rest</code> to one new <code>b…:rest</code>, and a decision on whether old addresses inside signed links are rewritten (they cannot be, without breaking the signature) or resolved through the older spelling for ever. Not decided.</div>

**The bootstrap set.** To resolve an address you need the language. To get the language you need to resolve its address. Three languages break this circle. An implementation has them built in.

<div class="fig">
<div class="fl mid">
<div class="bx"><span class="tr">bafy…q4a:photo-7</span><small>an address in an instance</small></div>
<div class="ar">▶<small>scheme</small></div>
<div class="bx a"><b class="t">language language</b>a language address → its code and description<small>built in</small></div>
<div class="ar">▶</div>
<div class="bx b"><b class="t">the language</b>resolves <code>photo-7</code></div>
<div class="ar">▶</div>
<div class="bx g"><b class="t">the tree</b>signed by its author</div>
</div>
<div class="cap">Figure 24. Resolving an address through the bootstrap set.</div>
</div>

| Bootstrap language | Resolves | Role |
|---|---|---|
| **language language** | a language address → the language (code and description) | resolver |
| **agent language** | an author IRI → the agent's keys and public scope | resolver |
| **neighbourhood language** | a neighbourhood address → its description: its carrier, its first social DNA | resolver |

**Joining a neighbourhood, step by step.** This is the bootstrap set at work. It also shows that a neighbourhood is nothing more than an address, a carrier and trees.

<div class="fig">
<div class="fl">
<div class="bx a" style="flex:1.25"><b class="t">1 · In Bob's home scope</b><span class="tr s">EMIT
  JOIN
    URI &lt;neighbourhood:…&gt;</span><small>The scheme says: ask the neighbourhood language.</small></div>
<div class="bx b"><b class="t">2 · Neighbourhood language</b><span class="tr s">NEIGHBOURHOOD
  CARRIER &lt;bafy…c7q:…&gt;
  SOCIAL_DNA &lt;address&gt;</span><small>A signed tree: which carrier, which first rules.</small></div>
<div class="bx b"><b class="t">3 · Language language</b>resolves the carrier's address to its code and its protocol<small>the node installs the carrier</small></div>
<div class="bx g"><b class="t">4 · A new scope</b>the carrier brings the statements of the peers; the social DNA is among them<small>a new <code>/PERSPECTIVE</code> entry appears in the home scope</small></div>
</div>
<div class="cap">Figure 25. Joining a neighbourhood. The symbols of the tree in step 2 are invented to show the form.</div>
</div>

### 6.6 An agent is a receptor: direct messages

<span class="tag de">DESIGN</span> · a reading of AD4M's direct message language. No code in the spec repository.

Section 4.3 said that an agent is a receptor: it has an address and it connects to carriers. AD4M has the part for this already. Every agent names a *direct message language*. In trees, that language is simply **the protocol that the agent declares for receiving trees**. The agent's public scope answers DESCRIBE with it:

```
DESCRIBE  at <did:key:z6MkBob>   →   DESCRIPTION
  PROTOCOL
    INTERACTION
      NAME     "message"
      ACCEPTS  /MESSAGE/(TEXT, ?REPLY_TO)
      ANSWERS  /RECEIPT | /REFUSAL
```

Sending a direct message is an EMIT of a declared tree to the agent's address:

```
EMIT  at <did:key:z6MkBob>
  MESSAGE ( TEXT "Coffee at Luna?" )            said by Alice, signed
```

So there is no special case for an inbox. A language, a neighbourhood, an agent and a social organism are each "a receptor with a declared protocol", and a sender treats them the same way: describe first, then emit a tree that the receptor declared. An agent can declare more than messages: an invitation, a request for a signature, a payment.

*The `MESSAGE` tree is invented to show the form. `at <address>` is written here only to show which receptor gets the signal; the spec has no syntax for it yet. How the functions of today's direct message language map to this was not re-read for this draft.*

### 6.7 Identity and bots

Section 3.10 left identity as a hole. Layer 2 fills it with the agent language:

1. An `AUTHOR` is an IRI. It is an address like any other.
2. The scope resolves it through the agent language to the agent's keys. `PROOF_ANCHOR` says *where in the key history* to look, so that a key which was valid when the statement was made still counts after it was replaced.
3. The scope checks the signature over the signed bytes with that key.
4. If all of this holds, the level is `verified`.

An author that the scope cannot resolve stays at `signed`. The statement is not rejected. DESCRIBE lists the identity methods that a scope can resolve.

**Bots.** A bot is an agent with its own IRI and its own keys. Nothing in a provenance marks it as a bot, and nothing says whose it is. That link is a statement of its own, and the agent language resolves it:

```
AGENT <did:key:z6MkAssistant>
  ACTS_FOR <did:key:z6MkAlice>      said by the assistant
AGENT <did:key:z6MkAlice>
  HAS_AGENT <did:key:z6MkAssistant> said by Alice
```

A reader who cares asks the agent language "whose agent is this?" and gets the human, if both sides said so. A reader who does not care sees an agent like any other. *The two symbols are invented to show the form. The exact form of this link in AD4M's identity system was not re-read for this draft.*

### 6.8 Today's language interface, said with signals

A reading of `ad4m-lang.wit` on `dev` at `942b05b88`. Nothing was run.

| Language interface today | Signal | As a tree |
|---|---|---|
| `expression`: create, get, address-of | RESOLVE | PUT a value → address. GET an address → signed tree |
| `perspective-commit`: commit(diff) | EMIT | statements to add and to take back, each already signed |
| `perspective-sync`: sync, render | EMIT upward, ASK | the carrier emits what peers said; render = ASK for everything |
| current-revision, sync-state | ASK live | `/SYNC_STATE`, `/REVISION` |
| `perspective-query`: by-author, all, link-pattern | ASK | `{by:…}`, a pattern, the envelope |
| `perspective-query`: sparql, prolog | ASK with `QUERY` | the named escape (Section 8.11) |
| `peers`: set-local, remote | EMIT, ASK | `/PEER` trees |
| `telepresence`: status, signal, broadcast | SIGNAL | payload tree, optional `TO`, level `hosted` |
| `mount`: shapes(), snapshot() | DESCRIBE, ASK | SHAPE trees; its instances as trees. Today: JSON in a string, all at once, not live |
| `interactions`: list-for(address) | DESCRIBE, EMIT | Section 6.1 |
| `lifecycle`, `ui`, `language-source` | DESCRIBE, RESOLVE | name, version, icons; source = RESOLVE at the language language |
| `agent`: did, sign, create-signed-expression | host | the language asks its host to turn a tree into a statement: the identity hole, seen from inside |
| `storage`, init, teardown, on-pause | host | private to the language; not part of the interface |

If languages become protocols, that interface can shrink to two functions: *describe*, and *send a tree, get a tree*. This is not a request for the pull requests now in review.

## 7 · What exists today

<div class="fig">
<div class="fl">
<div class="bx g"><b class="t">BUILT · layer 1 in a Ceptr fork</b>provenance, coverage, levels, pattern clauses, the identity and role holes<small><code>coasys/ceptr-js</code>, pull requests #1 and #2 inside the fork · 222 tests</small></div>
<div class="bx g"><b class="t">BUILT · a reference scope</b>the five signals, flows and a home scope, in memory, for several agents in one process<small><code>coasys/ad4m-spec</code> · 54 test vectors · 155 tests</small></div>
<div class="bx a"><b class="t">ADAPTED · the same signals over AD4M</b>an adapter onto today's client calls<small>36 of 54 vectors, against a fake · never run against the executor</small></div>
<div class="bx x"><b class="t">DESIGN · everything else</b>anchors, real hashes and signed bytes, reading rules, actions, views, languages as protocols, agents as receptors, addresses, grants</div>
</div>
<div class="cap">Figure 26. Three built parts and a large designed one. AD4M itself is not in this picture: it runs links, shapes, flows and languages today, in its own way.</div>
</div>

### 7.1 The fork of ceptr-js: provenance and coverage

Repository `coasys/ceptr-js`, a fork of `zippy/ceptr-js`. Two pull requests, both **inside the fork** and both open. They have not been proposed upstream.

| Pull request | Branch | What it adds |
|---|---|---|
| #1 "Agent-centric semantic trees: provenance layer and Semtrex provenance clauses" | `agent-centric` | An optional provenance tree on a node (`PROVENANCE`, `AUTHOR`, `TIME`, `VIA`, `PROOF`). The clauses `{by:…}`, `{level>=…}`, `{at<…}`. A context argument on `match` with `self`, `level`, `hasRole`. |
| #2 "Provenance coverage: statements vs signed trees, safe inheritance, {own} and {by:^}" | `agent-centric-coverage`, on top of #1 | `COVERS edge` or `tree`, `COVERED_HASH`, `seal`, inheritance only through an intact seal, the merge example as a test. |

The tests of the second branch were run for working draft 1: **222 pass**. I did not run them again for this draft. Built with free strings for authors and with a 32-bit hash. So it proves the *rules*, and nothing may be signed with it for real.

### 7.2 Bug fixes for ceptr-js and ceptr-rs: open upstream

While building the test vectors we found a bug in upstream `ceptr-js`: a capture with `+` inside a group came back empty. It reproduces on `zippy/ceptr-js` at `7f12c12`. Fixing it showed related faults in how captures are kept and counted across backtracking and descents.

**Two bug-fix pull requests are now open upstream**, both opened on 12 Dec:

| Pull request | What it is |
|---|---|
| `zippy/ceptr-js` #1 "Semtrex: keep and count captures correctly across backtracking and descents" | 8 commits against `main`. Three review passes on our side found no regression against upstream results. |
| `zippy/ceptr-rs` #1 "Semtrex: fix group sibling_count for empty captures and end-of-parent" | The reported bug is **not** in `ceptr-rs`. A related fault in `sibling_count` is fixed. New tests parse their patterns from text. |

The earlier previews inside our forks are closed. This is the first, small contact with Eric's code. One point to settle with him: for a group that matches nothing, `ceptr-rs` and the C code report a capture with count 0. *I checked that both pull requests are open. I quote the review result from the notes of 12 Dec and did not re-run the comparison.*

### 7.3 The spec repository

Repository `coasys/ad4m-spec` (public, MIT). What I found at the time of writing: commit `e1849bd` of 12 Dec, 18:15. Its last four commits are local and were not pushed yet; they added value tests, flows, SIGNAL and RESOLVE, and the home scope. I ran the tests at that commit: **155 pass, 20 skipped**. Of the skipped ones, 18 are vectors that the AD4M adapter says it cannot run, and 2 are home-scope vectors that run, and pass, in their own test file.

| Package | What it is |
|---|---|
| `spec/vectors` | 54 test vectors as JSON. Language-neutral: a signal in, an answer out. They are the real specification of what is built. |
| `packages/core` | Tree type, signal builders, the `Scope` interface, social DNA types. MIT, no dependencies. |
| `packages/ceptr-binding` | The only package that imports `ceptr-js` (GPL-3.0): trees to and from `SemNode`, pattern parsing and matching. |
| `packages/memory-scope` | The reference scope, in memory: shapes, instances, validation, live asks, `EXPECT`, flows with a derived state, SIGNAL, RESOLVE for one built-in language, a home scope. Several agents can share one store in one process. No signatures: every statement is level `unsigned`. |
| `packages/conformance` | A runner that drives any scope over the vectors. |
| `packages/adapter-ad4m` | A scope over an AD4M perspective: `modelQuery`, `subscribe`, `mutate`, `registerShapes`. |

**The names in the code are older than this draft.** The code and the vectors say `MODEL` and `RECORD` where this draft says `SHAPE` and `INSTANCE`, and the home scope answers `/SCOPE` where this draft says `/PERSPECTIVE`. The rename is not done.

A vector is plain JSON, so that an implementation in any language can run it. A scope has to offer two operations: *send a tree, get a tree*, and *listen on a handle*. One step of vector 03, shortened, and the same step in the notation of this document:

```
{ "send":   { "symbol": "ASK", "children": [
      { "symbol": "PATTERN",
        "value":  "/TASK/(.*,STATUS=\"review\",.*)" } ] },
  "expect": { "symbol": "MATCHES", "children": [ … ] } }

ASK ( PATTERN /TASK/(.*, STATUS="review", .*) )   →   MATCHES ( … )
```

*The JSON above is shortened by hand from the form that `spec/vectors/README.md` describes; it is not a literal copy of the file.* This is what we would hand to Eric first: not our code, but 54 files that say what a scope must answer. If Moss can pass some of them, the two implementations meet.

The vectors cover: installing a shape; create and read; matching by value, by value set, by negation and by absent field; contains and ranges; alternation of shapes; captures over a relation; order by one or several keys, limit, offset, count; an envelope per capture; update with set, add and remove; delete; batch, all or nothing; receipts; `EXPECT`; live answers and cancel; `{by:$self}` and `{by:"…"}`; five kinds of refusal; DESCRIBE; flows (12 vectors: install, start a run, propose, accept, reject, a guard, a consensus rule with a role, a live ASK on the state); SIGNAL (2); RESOLVE (1); the home scope (2).

### 7.4 The AD4M adapter, and where AD4M is weaker than the description

The adapter passes 36 of the 54 vectors and skips 18. It says in DESCRIBE which capabilities it lacks, and the runner skips the vectors that need them: flows, SIGNAL, RESOLVE, the home scope, several agents. It runs against a fake perspective, `test/fake-perspective.ts`. **It has never run against the executor.** The fake hides real signatures, sync between peers, permissions and timing. Passing the vectors proves the translation and nothing more.

Four places where today's AD4M client gives less than the description asks. These are the "what would have to change" list for Josh:

1. **`EXPECT` is not atomic.** `mutate` takes no precondition. The adapter checks, then writes, in two calls. Another writer can get in between.
2. **Installing a shape is outside the batch.**
3. **`REMOVE` of one value on a single-valued field** clears it without checking the value.
4. **Provenance of captures comes from a second read**, not from the same snapshot as the instance. Fine for display, wrong for deciding a role.

The full table is `packages/adapter-ad4m/GAPS.md`. It also lists what the adapter does not map yet although AD4M has it: flows (`addFlow`, `proposeFlowTransition`, …), signals, expressions.

### 7.5 Flows: where they are built and where not

| Where | State |
|---|---|
| AD4M executor | <span class="tag bu">BUILT</span> Flows run natively: `SHACLFlow`, proposals, accepts, rejects, a state computed from signed links, and the agent tools `flow_state` and `flow_actions`. Seen in the code; not run for this draft. |
| Transition `actions` in AD4M | Stored and parsed. A text search of the executor found no code that runs them. |
| Reference scope (`ad4m-spec`) | <span class="tag bu">BUILT</span> since 12 Dec: install, run, PROPOSE, ACCEPT, REJECT, guards, consensus with a role, derived state, live ASK. 12 vectors. `ACTIONS` are read and not run. |
| AD4M adapter (`ad4m-spec`) | <span class="tag de">DESIGN</span> The adapter refuses flows. The mapping to AD4M's calls is written down in `GAPS.md` and not coded. |

### 7.6 What is design only

Honest list: symbols with anchors in the Ceptr fork (today: local numbers and free strings); named and content-addressed anchors, aliases, equivalence statements; the canonical encoding, content identifiers and signed bytes; the address hole; reading rules and `WRITABLE_BY` (the reference scope has no code for them); signatures and levels above `unsigned` in the reference scope; a carrier between processes; flows through the signals over AD4M; running `ACTIONS`; asking for open transitions; views; languages as protocols; agents as receptors and direct messages as EMIT; a social organism that signs as an agent; the address format of Section 6.5; grants; anything about Moss.

## 8 · The spec, in order

This is the normative core of draft 0.2, tightened and with the changes of 12 Dec applied. The explanations are in Sections 3 to 6; here are the rules. MUST and MAY are used as in RFC 2119. Each section starts with its tag. A section gets the weakest tag that applies to anything in it.

The tree and pattern notation is not parsed by any tool, with two exceptions: the test vectors of `ad4m-spec` (Sections 8.10 to 8.16 and 8.18) and the pattern clauses of Section 8.8, which our fork of `ceptr-js` parses.

Sections 8.10 to 8.12 keep the Task examples of the test vectors. The code and the vectors still write `MODEL` and `RECORD` where this text says `SHAPE` and `INSTANCE` (Section 7.3).

<div class="key">Layer 1 · Agent-centric semantic trees. Never says scope, language, shape or flow.</div>

### 8.1 Trees and patterns

<span class="tag bu">BUILT</span> · `ceptr-js` (upstream, Eric's code): tree type, Semtrex parser and matcher.

A semantic tree is a node with a **symbol**, an optional **value**, and **children** in order. A pattern (Semtrex) is a regular expression over trees. The forms used in this document:

| Form | Meaning |
|---|---|
| `/TASK` | a node with symbol TASK at the root |
| `/TASK/(TITLE, STATUS)` | TASK whose children are TITLE, then STATUS |
| `STATUS="done"` | symbol and value must both fit |
| `.` and `.*` | any one node; any number of nodes |
| `A \| B` , `~X` | A or B; not X |
| `<name: X>` | match X and give it back under `name` (a capture) |

A sequence of children must match from the first child. To skip children, write `.*`.

### 8.2 Symbols have global anchors

<span class="tag de">DESIGN</span> · decided 12 Dec. Today `ceptr-js` uses local numeric ids for symbols, and authors are free strings.

1. Every symbol has a global anchor. An anchor is an IRI (`scheme:rest`). Every author and every address value is an IRI too.
2. A local numeric id is a handle inside one program. On the wire and in signed bytes an implementation MUST use the IRI.
3. Two IRIs are the same if and only if their strings are equal, character by character. No other comparison is done. An IRI need not resolve.
4. A **named anchor** fixes a meaning and says nothing about structure. Two scopes MAY build different trees under the same named anchor.
5. A **content-addressed anchor** contains the content identifier of a definition or of a language (Section 8.5). It pins that exact definition.
6. A **symbol table** maps short local names (aliases) to anchors for one document or one scope: `SYMBOL_TABLE ( PLACE <https://schema.org/Place>, … )`. An alias MAY name a language by its content identifier. Whether aliases are private or shared, and what happens on a clash, is open.
7. Resolving a symbol's anchor gives the definition of that symbol.
8. A claim that two anchors mean the same is a statement, with provenance. A scope MAY accept or refuse it.

### 8.3 Provenance

<span class="tag bu">BUILT</span> · fork `coasys/ceptr-js`, `src/provenance.ts`; `test/provenance.test.ts`. Built with free strings for authors.

```
PROVENANCE
  AUTHOR   <IRI of the author>
  TIME     "2026-12-12T10:00:00.000Z"       a claim of the author
  COVERS   edge | tree                      default: edge
  COVERED  <content identifier>             the seal
  ?VIA     <IRI of a host>                  set by a host, not signed
  ?PROOF   ( PROOF_KEY, PROOF_SIGNATURE, ?PROOF_ANCHOR )
```

Provenance hangs on a node and is not a child of it. Walks, paths, content identifiers and matching without clauses MUST NOT see it. It has no field for a scope, and none for "on behalf of". In the code, `COVERED` is still called `COVERED_HASH`.

### 8.4 Coverage

<span class="tag bu">BUILT</span> · same branch: `coveredHash`, `seal`, `effectiveProvenance`, `isCoverageIntact`; `test/provenance-coverage.test.ts` (27 tests).

1. `COVERS edge`: the author vouches for this node only: its symbol, its value, and the identity of its parent (the parent's symbol and value). Not for its position, its siblings or its children.
2. `COVERS tree`: the author vouches for this node and for every descendant that has no provenance of its own. A descendant with its own provenance is left out, with its whole subtree.
3. A node without its own provenance inherits only from the nearest ancestor that has provenance, and only if that ancestor says `COVERS tree` and its seal is intact.
4. A seal is intact when the stored `COVERED` equals the identifier computed from the content. A missing value is not intact.
5. A broken claim vouches for nothing: no author, no time, level `unsigned`, for the node and for everything that would inherit through it.

### 8.5 Canonical encoding and content identifiers

<span class="tag de">DESIGN</span> · a proposal. Today's library computes a 32-bit number (`treeHash`, `coveredHash`). That is enough for tests and not enough to sign.

A node is encoded as a CBOR array of three items, with the deterministic encoding of RFC 8949, section 4.2.1:

```
node     = [ symbol, value, children ]
symbol   = text string         the symbol IRI
value    = null                no value
         | text string | integer | true | false | byte string
         | tag 32 (text)       an IRI used as a value (an address)
children = [ * node ]          in tree order
```

- Text is UTF-8, taken as it is. No Unicode normalisation. No floating point: a number with a fraction is written as text. Provenance is never part of these bytes.
- The **content identifier** of a tree is a CIDv1: codec `cbor` (0x51), then a multihash of the canonical bytes. An implementation MUST be able to check `sha2-256`. Text form: base32, lower case. (`dag-cbor` is not used, because it forbids tag 32.)
- The same content said by two authors has one content identifier.
- `COVERED` for `tree`: the node as above, with every descendant that has its own provenance left out. For `edge`: `[ symbol, value, parent ]`, where `parent = [ parent symbol, parent value ]`, or `null` at a root.

### 8.6 Signed bytes

<span class="tag de">DESIGN</span> · a proposal. Built today is an older text form, `ceptr-prov|2|<covers>|<hash>|<author>|<time>`, over the 32-bit hash.

```
[ "acst-statement", 3, covers, covered, author, time ]

covers   = "edge" | "tree"
covered  = byte string       the CID of Section 8.5, binary form
author   = text string       the author IRI
time     = text string       UTC, always YYYY-MM-DDTHH:MM:SS.sssZ
```

The bytes that a signature covers are the deterministic CBOR encoding of this array. `time` MUST have exactly this form, so that comparing two times is comparing two strings. `VIA` is not signed; a host adds it later. The signature scheme is not fixed here: `PROOF_KEY` names the key, and the key names its scheme.

### 8.7 Levels

<span class="tag bu">BUILT</span> · `provenanceLevel`, `levelAtLeast`; `test/provenance.test.ts`, `test/semtrex-provenance.test.ts`.

| Level | When |
|---|---|
| `unsigned` | no provenance, or a broken seal |
| `hosted` | `VIA` without `PROOF`: a component that is not agent-centric says who sent it |
| `signed` | a `PROOF` is attached; nobody checked it here |
| `verified` | the caller checked the proof and says so |

The library gives the first three. `verified` only comes from a function that the caller supplies. A broken seal is always `unsigned`, even if the caller's function says more.

### 8.8 Provenance clauses in patterns

<span class="tag bu">BUILT</span> · `src/semtrex-parser.ts`, `src/semtrex-match.ts` in the fork; `test/semtrex-provenance.test.ts` (20 tests).

| Clause | Meaning |
|---|---|
| `{by:"did:key:z6MkAlice"}` | said by this author |
| `{by:$self}` | said by the agent that runs the match |
| `{by:@MEMBER}` | said by an author who has the role MEMBER |
| `{by:<who>}` | give the author back under the name `who` |
| `{by:^}` | said by the same author as the parent node |
| `{own}` | the node has its own provenance, not an inherited one |
| `{level>=signed}` | the level is at least this |
| `{at<"T"}` `{at>="T"}` | the claimed time is before / not before T |

Clauses combine with a comma, which means "and". Counting is not part of a pattern; `distinctAuthors` counts over collected matches.

### 8.9 The three holes

<span class="tag de">DESIGN</span> · two of the three are built: `ProvenanceContext` with `self`, `level(node)`, `hasRole(author, role)`, passed as the third argument of `match`. The third, `resolve(iri)`, is planned as a third stacked change in the fork.

The caller MAY supply each function. If a function is missing, a clause that needs it does not match; it does not raise an error. With `resolve`, a pattern can walk through an address as if the resolved tree stood there.

<div class="key">Layer 2 · The AD4M spec: scopes, signals, social DNA, languages.</div>

### 8.10 ASK

<span class="tag bu">BUILT</span> · `packages/memory-scope`; vectors 02 to 13, 22 to 26, 31, 33 to 36.

```
ASK
  PATTERN   /TASK/(.*, STATUS="review", .*)
  ENVELOPE  ( ORDER ( KEY created, DIRECTION descending ),
              LIMIT 20, OFFSET 0, COUNT )
  LIVE
→ MATCHES ( ?HANDLE, ?TOTAL, *MATCH ( INSTANCE, SHAPE, …captures… ) )
```

1. The scope MUST run the whole ASK or answer with a REFUSAL. It MUST NOT drop a part silently.
2. `ORDER KEY` is a capture name, or `created` / `updated` from the instance rule. With no order, the reference scope answers in order of insertion.
3. `SHAPE` says which branch matched when the pattern is `A | B`.
4. `INSTANCE` carries the instance root's provenance — the author and time of the create that made it (Section 5.1: the root holds the create's provenance). It is how a reader learns who made an instance and when, without a capture for it.
5. With `LIVE`, the scope sends a full new `MATCHES` when the answer changes. A live answer MUST equal the answer that a new read-once ASK would give at that moment. If nothing changed, nothing is sent. `CANCEL ( HANDLE <h-1> )` stops it.

### 8.11 ASK: the additions

<span class="tag de">DESIGN</span> · four of the six additions are built in the reference scope since 12 Dec. For the other two I found no code.

| Addition | Form | Why | Status |
|---|---|---|---|
| contains | `TITLE~"spec"` | text search | built, vector 33 |
| ranges | `VALUE<5`, `VALUE>5` | offered in We's contract | built, vector 34 |
| envelope per capture | `FOR c ( ORDER …, LIMIT 3 )` | "the three newest comments" | built, vector 36 |
| derived trees | `/RUN( … )` | the state of a flow run is computed, not stored | built, vector 47 |
| count as a result | `#<n: COMMENT>` | counts shown in lists | design |
| named query | `QUERY ( KIND <iri>, TEXT "…" )` | the escape below | design |

The built forms are in the vectors and may differ in detail from the forms in this table.

Pattern plus envelope is the generic query language. It is weaker than SPARQL on purpose. It cannot say joins, aggregates other than a count, or "which instances point *to* this one". For these, an ASK MAY carry `QUERY ( KIND <iri>, TEXT "…" )` instead of `PATTERN`. `KIND` names a query language by IRI, for example SPARQL. DESCRIBE lists the kinds a scope runs. A scope that does not run the kind MUST refuse with `not-supported`. An interface that uses the escape is no longer portable, and it knows that.

### 8.12 EMIT

<span class="tag bu">BUILT</span> · `packages/memory-scope`; vectors 01, 14 to 21, 32.

```
EMIT
  BATCH
    EXPECT ( PATTERN /TASK/(.*, STATUS="review", .*), HASH "9c1f02aa" )
    CREATE ( SHAPE "Task", TITLE "Write the spec", STATUS "todo" )
    UPDATE ( INSTANCE <task-1>, SET ( STATUS "review" ) )
    DELETE ( INSTANCE <task-9> )
→ RECEIPT ( ID <address>, ID <address>, … )
```

1. A batch is all or nothing. The first refusal stops it and nothing is applied.
2. The receipt carries one address per operation, in order.
3. `EXPECT` is optional. The batch fails if the answer to that pattern (or to that live handle) no longer has that hash. The hash is today a 32-bit number over the answer; it should become the content identifier of Section 8.5.
4. `UPDATE` has `SET`, `ADD` and `REMOVE`.
5. Installing a shape is `CREATE ( SHAPE … )` with a definition tree. Installing a shape whose name exists is refused.
6. A scope or language MUST refuse (`invalid`) an EMIT whose tree is neither one of the forms above nor matched by a declared `ACCEPTS` pattern (Section 8.19).

### 8.13 Refusal

<span class="tag de">DESIGN</span> · five kinds are built and tested (vectors 27 to 29, 37, and the flow vectors). The other two are design.

```
REFUSAL ( KIND not-supported, WHAT "ENVELOPE/FOR", MESSAGE "free text" )
```

| Kind | Meaning | Status |
|---|---|---|
| `not-supported` | this scope does not run that now (current capability, it may learn it later) | built |
| `not-allowed` | this caller may not do that here | built |
| `invalid` | the signal is malformed, or breaks the shape | built |
| `not-found` | the address or instance does not exist here | built |
| `already-exists` | create with an address or a name that is taken | built |
| `unavailable` | it cannot answer now (offline, not synced, internal error) | design |
| `timeout` | it gave up waiting | design |

A scope MUST use one of these kinds. Implementations agree on `KIND` and `WHAT` (a path of symbols); `MESSAGE` is free. The error codes of `ad4m-lang.wit` map onto these kinds: `not-implemented` → `not-supported`, `invalid-argument` → `invalid`, `permission-denied` → `not-allowed`, `internal` → `unavailable`.

### 8.14 DESCRIBE

<span class="tag bu">BUILT</span> · `packages/memory-scope`; vector 30. Built: shapes and capabilities.

```
DESCRIBE → DESCRIPTION
             SOCIAL_DNA   ( SYMBOL_TABLE, *SHAPE, *FLOW, *VIEW )
             CAPABILITIES ( … what this scope can run … )
             ?PROTOCOL    ( *IMPORT, *INTERACTION )       Section 8.19
```

The test runner uses the capabilities to skip vectors that a scope says it cannot run.

### 8.15 SIGNAL and RESOLVE

<span class="tag bu">BUILT</span> · `packages/memory-scope`; vectors 50 to 52. In memory only: a SIGNAL reaches the other agents of the same process, and RESOLVE works for one built-in language. The AD4M adapter refuses both with `not-supported`.

```
SIGNAL  ( TAG "presence", ?TO <agent>, PAYLOAD ( …any tree… ) )
RESOLVE ( GET <address> )                      → the tree, with provenance
RESOLVE ( PUT ( LANGUAGE <address>, VALUE … ) ) → <address>
```

In the built form, `PUT` names the language with `KIND`; the form above is the one this text proposes.

The scope passes a SIGNAL payload to the peers of the scope and does not store it. It arrives with provenance `( AUTHOR <sender>, VIA <host> )` and no proof: level `hosted`. The media stream of a call does not ride on SIGNAL; that stays with the host.

### 8.16 Home scope, and grants

<span class="tag de">DESIGN</span> · built in memory since 12 Dec (vectors 53, 54): `/ME`, the list of scopes (in the code: `/SCOPE`), `CREATE`, `JOIN`, `LEAVE`. `PUBLISH` is refused. `/SESSION` and grants have no code. Today the We connector calls the AD4M client directly for all of this. AD4M's capability code was not re-read.

The home scope answers the patterns `/ME`, `/SESSION` and `/PERSPECTIVE`, and accepts `CREATE ( PERSPECTIVE )`, `PUBLISH`, `JOIN` and `LEAVE` (Section 4.4). About permissions the spec says three things, and only these:

1. A scope MAY refuse any signal with `REFUSAL not-allowed`.
2. DESCRIBE answers for **this caller**: it lists what this caller may do here.
3. A **grant** is a signal kind plus a pattern. It is a signed tree in the home scope of the one who gives it. A signal is allowed when its tree matches a `MAY` pattern.

```
GRANT                                   COVERS tree, signed by Alice
  HOLDER  <did:key:z6MkAssistant>
  SCOPE   <neighbourhood address>
  MAY     ( SIGNAL ASK,  PATTERN /PLACE )
  MAY     ( SIGNAL EMIT, PATTERN /UPDATE/(INSTANCE, SET/(RATING)) )
  ?UNTIL  "2027-01-01T00:00:00.000Z"
```

Not in the spec: tokens, the dialog in which a user approves a request, where grants are stored.

### 8.17 Shapes, reading rules, the instance rule

<span class="tag de">DESIGN</span> · built and tested: `NAME`, `PROPERTY` (`NAME`, `TYPE`, `REQUIRED`), `RELATION` (`NAME`, `SHAPE`, `MANY`, `ORDERED`), validation (vectors 01, 28), and the order keys `created` / `updated` (vector 10). `READ` and `WRITABLE_BY` have no code.

1. Several statements for one property, by different authors, coexist. "Single" means one value per author.
2. A shape declares a reading rule per property:

| `READ` | The value shown is |
|---|---|
| `latest` | the statement with the latest time, by any author who may write |
| `creator` | the statement by the author of the instance |
| `mine` | the statement by the agent who asks |
| `agreement` with `N`, `FROM_ROLE` | the value that at least *n* authors with that role have said |
| `all` | every statement, each with its author and time |

3. `WRITABLE_BY` is a provenance clause. A statement by an author who may not write the property is ignored by every reading rule. It is not deleted.
4. Two implementations MUST give the same value for the same set of statements. For `latest`, when two times are equal, the statement with the smaller `COVERED` identifier (compared as bytes) wins. This tie-break is a proposal.
5. **Instance rule.** Author of an instance = the author of its root statement. Created = the time of that statement. Updated = the latest time of any statement in the tree.

### 8.18 Flows and views

<span class="tag bu">BUILT</span> flows in the reference scope (`packages/memory-scope/src/flow.ts`; vectors 38 to 49), and natively in the AD4M executor. <span class="tag de">DESIGN</span> flows over AD4M through these signals (the adapter refuses them); running `ACTIONS`; open transitions; views.

| Tree | AD4M `SHACLFlow` | Meaning |
|---|---|---|
| `STATE ( NAME, VALUE )` | `states[]`: `name`, `value` | the state with the lowest value is the first one |
| `REQUIRES` | `requires` | a guard: the state can be entered only if the pattern matches |
| `CONSENSUS_RULE ( N, FROM_ROLE )` | `consensusRule { n, fromRole }` | how many different agents must accept, and who counts |
| `TRANSITION` | `transitions[]`: `actionName`, `fromState`, `toState` | an allowed move |
| `ACTIONS` | `actions` | writes that happen when the move happens |

1. A flow definition is a tree. A **run** is that tree with its open slots filled by statements: one that starts it, then `PROPOSE`, `ACCEPT` and `REJECT`, each by its author.
2. The state of a run is never stored. Every peer computes it from the statements it holds. Two peers that hold the same set of statements MUST compute the same state.
3. A transition is met when the `CONSENSUS_RULE` of its target state counts enough distinct authors over the proposals for that transition that were made in its `FROM_STATE`. The count is per transition, not per proposal. `FROM_ROLE` is how layer 2 fills the role hole: `{by:@MEMBER}` asks the scope to run the role pattern. A rule with `N 0` is never met. No rule means `N 1`.
3a. **Order rule.** The state is the end of a walk. The walk starts at the first state. Out of each state it takes the transition that was met earliest, and then it continues from the target state. These rules apply:
   - The time of a vote is the time its author gave it. The proposer votes at the time of the proposal.
   - A transition is met at the time of the n-th distinct author, with votes in order of (time, author, proposal). The walk cannot take a transition earlier than the time at which it came into the state.
   - Proposals that the walk used for a transition are not used again.
   - Ties go by (time, target state name, first proposal id).
   - Contention: if the earliest transition would make the target of another met transition unreachable, the walk stops in the current state. A target is reachable only through transitions that have at least one counted vote.
   - The walk uses only the statements that exist now. If a vote is taken back, the state is computed again without it, and the run can move back.
   The reference scope also requires that the `REQUIRES` pattern of the target matches the instance at the time of the walk. AD4M checks `requires` only when a proposal is made. Vectors 68 to 70 test this rule.
4. An instance moves by `EMIT PROPOSE`, `ACCEPT`, `REJECT`; the state of a run is an ASK (Section 5.2).
5. A transition MAY carry `ACTIONS`. The form of an action and the author of what it writes are open (Section 9). No implementation runs them today.
6. A scope SHOULD answer an ASK for the transitions that are open to the caller from the current state of a run. The form is open.
7. A flow MAY have no states. It then describes one simple operation.

In AD4M, `requires` and `fromRole` are `modelQuery` queries in JSON; here they are patterns. A view is a tree with patterns in it, compiled by an adapter; its format is open.

### 8.19 Receptors and languages: protocol, roles, carrier contract, mount

<span class="tag de">DESIGN</span> · decided 12 Dec. No code. Not part of the pull requests now in review.

1. A language declares its protocol as `INTERACTION ( NAME, ACCEPTS <pattern>, ANSWERS <pattern> )` trees, returned by DESCRIBE. An interaction is an EMIT of a tree that matches an `ACCEPTS` pattern. There is no CALL form.
2. A protocol MAY import other protocols, symbol tables and shapes by address.
3. A **resolver** answers RESOLVE. A **carrier** moves statements and signals between the peers of a scope. One language may be both.
4. A carrier MUST keep the six points of Section 6.3: unchanged; arrives in the end; a set, not a sequence; twice is once; signals are best effort; sync state is askable.
5. A language that answers DESCRIBE, ASK and EMIT is a scope. A shape with `STORED_BY <language address>` mounts it: signals for that shape are passed to the language.
6. A **receptor** is anything with an address that connects to carriers. A tree is a pattern that the receptor identifies on a carrier. It can read the same signal with several trees, and it learns new patterns from what arrives. A receptor is defined by the carriers it accepts, not by a list of trees. A scope, a language and an agent are receptors. A language can also be a carrier. DESCRIBE lists the carriers a receptor is connected to and the patterns it matches now.
7. An agent's public scope declares, in DESCRIBE, the protocol by which the agent receives trees. A direct message is an EMIT of a declared tree to the agent's address. In AD4M this protocol is the agent's direct message language.
8. A neighbourhood that has an agent address (a social organism) declares its protocol the same way. Who signs for it is open.

### 8.20 Addresses, bootstrap, identity, host

<span class="tag de">DESIGN</span> · the three bootstrap languages exist in AD4M today; their role here is a reading. The level hook is built (Section 8.9).

1. An address is `<language>:<rest>`. `<language>` is a well-known name (`did`, `neighbourhood`, `literal`, …) or the CIDv1 of the language's code in base32. `<rest>` is understood only by that language.
2. An implementation MUST accept the older spelling `<hash>://<rest>` and SHOULD write the new one.
3. Every implementation has three languages built in: the language language, the agent language, the neighbourhood language (Section 6.5).
4. An `AUTHOR` is an address. The scope resolves it through the agent language to keys, at the point of the key history that `PROOF_ANCHOR` names, and checks the signature over the signed bytes. If this holds, the level is `verified`. An author that cannot be resolved stays at `signed` and is not rejected.
5. A bot is an agent with its own IRI and keys. The link to its human is a statement that the agent language resolves. Provenance carries nothing about it.
6. **Stays with the host**, on purpose: sign-in and unlocking the node; key custody and devices; the media stream of a call; AI calls; node settings.

### 8.21 Mapping to AD4M today

<span class="tag ad">ADAPTED</span> · rows marked (a) run in `packages/adapter-ad4m` against the fake. All other rows are a reading of AD4M's code and documents and were not run.

| This spec | AD4M today |
|---|---|
| edge statement | `LinkExpression`: source, predicate, target + author, timestamp, proof |
| signed tree | `Expression`: author, timestamp, data, proof |
| a symbol's anchor | predicate URI; class name of a subject class |
| home scope | `agent.me`, `agent.status`, `perspective.all`, `neighbourhood.joinFromUrl`, `publishFromPerspective` |
| public perspective of an agent | `agent.byDID` |
| ASK, LIVE (a) | `modelQuery`; `subscribe` + query updates |
| envelope (a) | `order`, `limit`, `offset`, `count` |
| captures with author and time (a) | `links: […]` → `__links` rows |
| EMIT create, update, delete, batch (a) | `mutate { ops }`, returns `ids` |
| EXPECT (a, weaker) | none: a check before `mutate` |
| install a shape (a) | `registerShapes` |
| install a flow; PROPOSE, ACCEPT, REJECT | `addFlow`; `proposeFlowTransition`, `acceptFlowProposal`, `rejectFlowProposal` |
| open transitions | the agent tool `flow_actions` |
| `ACTIONS` | `FlowTransition.actions`: stored and parsed; no code found that runs them |
| an agent's protocol for receiving trees | the agent's direct message language |
| DESCRIBE (a, lossy) | `shapes()`, `sdnaFlows()`; capabilities written by hand in the adapter |
| SIGNAL | neighbourhood `sendSignal`, `sendBroadcast` |
| RESOLVE | `expression.get`, `expression.create` |
| reading rule, `WRITABLE_BY` | none. `writable` is a yes/no flag. A single-valued property reads one link. |
| instance rule | the same rule: author and created from the earliest link, updated from the latest |
| mount, interactions | `mount` and `interactions` in `ad4m-lang.wit`; pull requests #1913 to #1915 |
| grant | capability tokens (not re-read) |
| level `verified` | the stored signature verdict of a link |
| content identifier | AD4M uses multihash-based hashes; the bytes hashed are not those of Section 8.5 |

## 9 · Open questions, and what we would like from you

### For Eric and Art

1. **Is this the right addition to Ceptr?** Provenance as a tree that hangs on a node and is not a child; `edge` and `tree` coverage; the `{…}` clause in Semtrex. Would you take it upstream, in this form or another? What does it break in your picture of a semantic tree?
2. **Symbols, anchors and the compository.** Three questions in one. (a) Ceptr's `SemanticID` is a number in a context, and a symbol definition names one structure (we checked `def.c` and `sem-table.ts`). We keep the number as a handle and put a global anchor on the wire. Can Moss tools use anchors for symbols? If not, a table "symbol ↔ anchor" per bus is the bridge. (b) We use two kinds of anchor: a *named* one that fixes the meaning and leaves the structure free, and a *content-addressed* one that pins one definition. Is the first kind what you mean by semantic alternation, or does Ceptr want every symbol tied to one structure? (c) **Is this the compository?** Agent-centric trees, global anchors and languages together let anybody publish definitions and protocols and let anybody pull them in under local names, with no gatekeeper. We believe this is what the compository was meant to be. In the C code it is a stub, so we know it from documents only. What did you want it to do that this does not?
3. **MATCH or REQUEST: what is an ASK in Ceptr's terms?** There are two readings. An ASK is a *request* signal: a tree goes to a receptor and a response comes back. Or an ASK is an *expectation* that the interface plants in the scope: "when trees match this pattern, tell me". A read-once ASK looks like the first; a LIVE ASK looks like the second. We now have one signal with a `LIVE` flag. Should they be two things, with Ceptr's names? *I name Ceptr's instructions from memory of the code and did not re-read them.*
4. **Do trees on the Moss bus carry an author?** From one read of the `semtree` branch: tools publish trees with `publishTree(tree, topic)` and subscribe with a Semtrex, in memory. I saw no author on a tree. If there is none, everything on the bus is level `unsigned` or, with the tool as host, `hosted`. Is the Holochain agent key the natural author?
5. **Flows, run trees and protocols.** Section 5.2 claims two things. A flow is a *distributed run tree*: the definition is the tree, agents fill its open slots with signed statements, and every peer reduces it to the state. And a flow is a Ceptr protocol with signed steps and a count of distinct authors. Section 6.1 claims a language's interface is a protocol too. Does "run tree" fit what your VM reduces, or do we stretch the word? Art knows the protocol definitions best: do roles, inclusion and "role expression" map, and what is missing?
6. **Canonical encoding.** Section 8.5 proposes deterministic CBOR and CIDv1. Everything signed depends on it, and nobody else has checked it. Does Holochain's own hashing suggest another choice? What about order among siblings, which an edge statement does not sign?
7. **Licence.** `ceptr-js` and `ceptr-rs` say GPL-3.0. `ad4m-spec` and We are MIT, AD4M is CAL-1.0. Today one package links to the fork. In the last call Art raised a new licence for Ceptr himself. Until that is clear we keep the link in that one package, and the test vectors (plain data, MIT) are the shared base.
8. **The bug fixes.** Two small pull requests are open on `zippy/ceptr-js` (#1) and `zippy/ceptr-rs` (#1) (Section 7.2). Would you look at them? And which is right for a group that matches nothing: a capture with count 0, or no capture?
9. **Receptors at three sizes.** Section 4.3 uses one definition: a receptor is anything with an address that connects to carriers; trees are patterns it identifies on a carrier, several trees can read one signal, and it learns new patterns. An agent, a neighbourhood and a social organism are then the same box at three sizes, and an agent's direct message language is its declared protocol. Is that your receptor, between peers instead of inside one VM? And who signs for a group that acts as an agent: is a flow with a consensus rule the right answer?

What we do not know about Moss, in one table. Every filled cell comes from one earlier read of one branch.

| This spec | Moss, as far as seen |
|---|---|
| tree, pattern, symbol table | semantic trees, Semtrex, SemTable |
| scope | a bus (a group) |
| ASK | subscribe by Semtrex; live by nature; read-once unknown |
| EMIT | `publishTree(tree, topic)`; batch and receipt unknown |
| DESCRIBE | the SemTable; the rest unknown |
| provenance, content identifier, IRIs | unknown |
| SIGNAL, RESOLVE, shapes, flows, views, grants | unknown |
| carrier, identity | Holochain underneath; the contract and the mapping to an author IRI unknown |

### For Josh and James

1. **Josh: does the description fit the executor after your stack?** This draft was written against `dev` at `942b05b88`, with #2166 to #2171 known only from their texts. Where does the tree reading disagree with the type index, `supersedes` ordering and `getShacl`?
2. **Josh: the four gaps** of Section 7.4. Is a precondition in `mutate` (for `EXPECT`) reasonable? Can `__links` come from the same snapshot as the row?
3. **Josh: coexisting values and reading rules.** Today a single-valued property reads one link, and `writable` is a flag. `READ latest | creator | mine | agreement | all` and `WRITABLE_BY` would be new. Is that a small change in the executor's model layer or a large one?
4. **Josh: addresses.** `language:rest` instead of `hash://rest`, and base32 CIDv1 instead of base58 for language hashes. What breaks, and how would existing addresses in signed links be handled?
5. **Josh: transition `actions`.** `FlowTransition.actions` is parsed and stored. I found no code that executes it (a text search only). The spec now says: actions belong in a flow, and nothing runs them yet. Is that right? When AD4M builds them: what form should an action have, and who is the author of what an action writes? And can the executor answer "which transitions are open to me now" for every interface, as the agent tool `flow_actions` does?
6. **James: the view format.** Section 5.3 says only "a tree with patterns in it, compiled by an adapter to We templates". Is that the thin waist you want? The node names are yours to choose. Eric asked for the We template language in Moss; this would be the place where both meet.
7. **James: the home scope.** Would the We connector be simpler if identity, session and the list of perspectives were ASKs in a home scope, instead of 88 client methods? Which of them cannot be said that way?
8. **Both: the words.** Shape, instance, anchor, scope, receptor, statement, signed tree, carrier, resolver, reading rule. Are any of them wrong for people who know AD4M?
9. **Both: agents as receptors.** Section 6.6 reads the direct message language as the protocol that an agent declares for receiving trees. Does that fit how the direct message language works today, and how We uses it?

### Open for everybody

| # | Open point |
|---|---|
| 1 | **Meaning of a symbol.** String equality gives identity, not agreement. A definition behind a named anchor may change; one behind a content-addressed anchor cannot. Which one does a shape point at? |
| 1a | **Aliases.** Are the short names of a symbol table private to an agent or shared by the scope? What happens when two mounted vocabularies want the same short name? |
| 2 | **Old addresses.** Base58 hashes cannot be schemes (Section 6.5). The migration is not designed. A private perspective has no global address at all today. |
| 3 | **What "latest" means.** Time is a claim. An author can write a time in the future and win `latest` for ever. A scope could ignore statements whose time is later than their arrival plus a margin. Not decided. |
| 4 | **Taking a statement back.** Is a deletion a signed retraction? May anybody but the author retract? (A retracted accept moves a flow back: Section 8.18, order rule.) |
| 5 | **Carrier guarantees.** Is "arrives in the end" and "a set, not a sequence" the right minimum? A peer that was offline for a year; a carrier that prunes history; a carrier that should drop nodes nobody vouches for (Section 3.4). |
| 6 | **Patterns that ask backwards or join.** Today these go through the named escape, which is not portable. |
| 7 | **Flows over AD4M.** The reference scope runs flows through the signals (12 vectors). The AD4M adapter refuses them, so the proof against AD4M's own flows is still to be made. |
| 7a | **Actions.** What form does an action have? Who is the author of what an action writes: the one whose accept completed the move, or nobody, because every peer derives it? |
| 7b | **A group as an agent.** What makes a neighbourhood a social organism? Who signs for it, and how does an outsider check that? |
| 8 | **Grants.** Can a grant be passed on? How is it taken back? Does a pattern over signals say every limit that today's capability tokens can? |
| 9 | **Parent identity.** An edge binds to the parent's symbol and value. For an instance this is safe only if the root value is the instance's address. Not checked in the reference scope. |
| 10 | **The 32-bit hash.** Two different trees can share one. Nothing may be signed for real before Section 8.5 is built. |

### What we plan next

1. **Use this draft as the backbone** for the spec repository and the adapters: rename `MODEL`, `RECORD` and `/SCOPE` there, and add what this draft adds. Nicolas asked for this on 12 Dec.
2. **The two bug-fix pull requests are open upstream.** Wait for Eric.
3. **Run the AD4M adapter against the real executor, then put We on it.** Find what breaks: presence, calls, files. For Josh and James, when they have read this. On hold until Nicolas says go.
4. **Third change in the fork:** symbols with anchors and the address hole. Then the real encoding and hash (Section 8.5). After Eric's view on questions 1, 2 and 6.
5. **Offer the provenance pull requests to Eric** as one series. After step 4 and more documents.
6. **A first joint experiment:** one shape and one view, written once, shown in a We app and in a Moss tool. For the call of 17 Dec.

Nothing in this list is decided by this document.

### Not verified

- **Run for this draft:** the tests of `ad4m-spec` at `e1849bd` (155 pass, 20 skipped). **Not run again:** the fork branch `agent-centric-coverage` (222 pass, counted for draft 1). **Never run:** anything against the AD4M executor.
- **Checked for this draft, by reading only:** how Ceptr ties a symbol to a structure (`def.c`, `sem-table.ts`, `semantic-id.ts`); that the compository is a stub in the C code (a text search for the word); that `process.c` reduces run trees (its header comment); that the two upstream pull requests are open.
- **Flows in AD4M.** That flows are built in the executor comes from reading file names, types and tool descriptions on a working branch at `d75a44e82`, not `dev`. Nothing was run. That nothing runs transition `actions` comes from a text search of `rust-executor/src`; code elsewhere, for example in the JavaScript client, was not searched. "Actions-as-flows" is quoted from a comment in `SHACLFlow.ts`; whether the engine does it was not checked.
- **Semantic alternation.** Art Brock's and Eric Harris-Braun's term: symbol and structure alternate level by level (Section 3.7). The code shows the pattern (`_r_define_symbol`, `_r_define_structure`); we did not find the term itself written in the `zippy/ceptr` repository.
- **Section 1.2** is Data's write-up of Nicolas's notes. Section 1.1 (the history of Ceptr's two engines) is our reading of public Ceptr material; Art and Eric should correct it.
- **Nobody has implemented** Sections 8.2, 8.5, 8.6 or the address hole. The CBOR and CID details were written from memory of the standards, not checked against a library. The same holds for the IRI scheme rules quoted in Section 6.5 (RFC 3986).
- **Ceptr.** What Sections 2 and 6.1 say about receptors, expectations, protocols and inclusion comes from earlier reads of the Ceptr code and the 2016 talk. It was not re-read for this draft. Art and Eric will know where it is wrong.
- **AD4M.** How AD4M signs a link today, and so how far Section 8.6 is from it. Where AD4M uses multihash and over which bytes. The pull requests #1913 to #1915. The capability code. The identity system and the form of a bot-to-human link. The interface of the direct message language.
- **Invented to show a form:** the `PIN`, `INVITE` and `MESSAGE` interactions, `IMPORT`, `SAME_AS`, `OPEN_TRANSITION`, `ACTS_FOR` and `HAS_AGENT`, the layout of the RUN tree in Figure 20, the view node names, `at <address>`, the hash in `bafkrei…r4q:rating`, the address examples `neighbourhood:bafkrei…`, `literal:string:hello` and `bafybei…q4a:photo-7`. The schema.org IRIs are real terms; their use here is an example.
- **The counts from the We audit** (88 methods, 48 capabilities) are quoted from the audit of 12 Dec and were not counted again.
