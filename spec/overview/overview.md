<div class="cover">
<h1>AD4M in agent-centric semantic trees</h1>
<p class="sub">The big picture, in ten pages. It covers the main spec and the Social DNA spec. Most details are left out on purpose.</p>
</div>

<div class="fig big">
<div class="fl">
<div class="bx b"><b class="t">Ceptr: semantic trees</b>Every node has a named meaning. Semtrex matches patterns over trees.</div>
<div class="ar">+</div>
<div class="bx a"><b class="t">One addition</b>Every part of a tree says <b>who said it</b>.<small>provenance · global anchors · identity as a hole</small></div>
<div class="ar">=</div>
<div class="bx g"><b class="t">Agent-centric semantic trees</b>Trees that many agents can merge, and still know who said what.</div>
</div>
<div class="down">is enough to say all of AD4M</div>
<div class="fl">
<div class="bx"><b class="t">Agent</b>a receptor with a DID</div>
<div class="bx"><b class="t">Perspective</b>local, neighbourhood, or social organism</div>
<div class="bx"><b class="t">Social DNA</b>shapes, flows, views</div>
<div class="bx"><b class="t">Language</b>a protocol: trees in, trees out</div>
</div>
<div class="down">built in very different ways, meeting on the same trees</div>
<div class="fl">
<div class="bx x"><b class="t">AD4M</b>links, SHACL, SPARQL. Unchanged; an adapter translates.</div>
<div class="bx x"><b class="t">Moss</b>Holochain tools. An adapter translates.</div>
<div class="bx x"><b class="t">Reference scope</b>in memory, runs the test vectors</div>
<div class="bx v"><b class="t">Interfaces</b>We, AI agents</div>
</div>
</div>

## 1 · The claim

<div class="key">With one small addition to Ceptr's semantic trees, we can describe all of AD4M.</div>

The addition: every part of a tree says who said it. Ceptr runs on one VM. That VM made every tree, so it knows where each node came from. AD4M has no such VM. Trees come from many agents, over the network. So the tree itself must carry the author.

Art Brock and Eric Harris-Braun confirmed this is a good addition. They had not thought of it before.

<div class="pb"></div>

## 2 · Receptors, and the three things everything is built from

<div class="key">A receptor is anything with an address that receives trees. It matches each tree against its current patterns. It can learn new patterns from the trees it receives.</div>

<div class="fig big">
<div class="fl mid">
<div class="bx a" style="flex:.8"><b class="t">Any tree arrives</b><span class="tr">EMIT ( OPENING-HOURS
  DAY "mon"
  FROM "08:00" )</span></div>
<div class="ar">→</div>
<div class="sc" style="flex:1.4"><div class="st">Receptor <span>has an address</span></div>
<div class="fl"><div class="bx b"><b class="t">match</b>against the patterns it has <b>now</b></div></div>
<div class="fl" style="margin-top:6px"><div class="bx g"><b class="t">learn</b>a tree can carry a pattern or a whole protocol. The receptor may adopt it.</div></div>
<div class="fl" style="margin-top:6px"><div class="bx x"><b class="t">or keep / ignore</b>what it cannot match yet</div></div>
</div>
<div class="ar">→</div>
<div class="bx" style="flex:.8"><b class="t">Answer</b>a tree, or a REFUSAL: "I do not match this <b>now</b>"</div>
</div>
<div class="cap">Learning is the receptor's choice, never the sender's. It judges by who signed the tree, and by its own social DNA.</div>
</div>

Three things, all receptors:

<div class="fl tri">
<div class="bx a"><b class="t">Agent</b>An author, with a DID. Its public scope says what it matches now.</div>
<div class="bx g"><b class="t">Language</b>A protocol. It receives trees and answers with trees.</div>
<div class="bx b"><b class="t">Perspective</b>A scope: it holds statements and runs social DNA.</div>
</div>

So a receptor is not defined by a fixed list of trees. It is defined by what it matches today. This is receptivity in Art Brock's sense.

<div class="pb"></div>

## 2b · Perspectives are polymorphic, and they stack

A perspective has three forms. From the inside they are the same thing.

<div class="fig big">
<div class="fl">
<div class="sc home"><div class="st">Local perspective <span>one agent</span></div><div class="bx">private statements, its own social DNA</div></div>
<div class="sc"><div class="st">Neighbourhood <span>shared</span></div><div class="fl"><div class="bx a">Alice</div><div class="bx a">Bob</div><div class="bx a">Carol</div></div></div>
<div class="sc pub"><div class="st">Social organism <span>a neighbourhood with a DID</span></div><div class="bx">it acts as <b>an agent again</b></div></div>
</div>
<div class="down">a social organism is an agent, so it can join another neighbourhood</div>
<div class="sc pub" style="margin:0 6%"><div class="st">Social organism: the city <span>an agent</span></div>
<div class="fl">
<div class="sc pub"><div class="st">Social organism: café club <span>an agent</span></div><div class="fl"><div class="bx a">Alice</div><div class="bx a">Bob</div></div></div>
<div class="sc pub"><div class="st">Social organism: bakers <span>an agent</span></div><div class="fl"><div class="bx a">Dan</div><div class="sc pub"><div class="st">night shift</div><div class="bx a">Eve</div></div></div></div>
<div class="bx a" style="flex:.5">Frank</div>
</div></div>
<div class="cap">Wholes become parts. Each box has an address and speaks the same five signals. These are holons.</div>
</div>

Ceptr has receptors inside receptors, on one VM. Here they stack between peers.

One part is open: how a group signs as one agent. The natural answer is a flow with a consensus rule.

<div class="pb"></div>

## 3 · Five signals

Any interface reaches any receptor with five signals. Every signal is a tree. Every answer is a tree.

<div class="fig big">
<div class="fl mid">
<div class="bx v" style="flex:.6"><b class="t">Interface</b>We<br>an AI agent<br>a test runner</div>
<div style="flex:2.2">
<div class="sig"><b>ASK</b><span>a pattern</span><i>→</i><span>the matches, and again when they change</span></div>
<div class="sig"><b>EMIT</b><span>a tree, said by me</span><i>→</i><span>a receipt</span></div>
<div class="sig"><b>DESCRIBE</b><span>&nbsp;</span><i>→</i><span>its social DNA, what I may do here</span></div>
<div class="sig"><b>SIGNAL</b><span>a short-lived tree</span><i>→</i><span>to the peers, not stored</span></div>
<div class="sig"><b>RESOLVE</b><span>an address</span><i>→</i><span>the tree behind it</span></div>
<div class="ref">any of them can answer with a REFUSAL that names what was not done</div>
</div>
<div class="sc" style="flex:.7"><div class="st">Receptor</div><div class="bx">statements<br>social DNA<br>a carrier</div></div>
</div>
</div>

Three rules:

- **All or refuse.** A scope runs the whole signal, or it says which part it did not run.
- **No single edges.** An interface emits whole trees. The scope turns them into signed statements.
- **Describe first.** Then a refusal is never a surprise.

<div class="pb"></div>

## 4 · Social DNA as trees

Social DNA has three parts. One example runs through all three: a **Task**, a **Delivery** flow, and a **board**.

<div class="fl tri">
<div class="bx b"><b class="t">Shape</b>what a thing is</div>
<div class="bx g"><b class="t">Flow</b>how it moves, and who decides</div>
<div class="bx v"><b class="t">View</b>how it is shown</div>
</div>

### Shape: what a Task is

![Shape](figures/sdna-shape.svg)

A shape is a tree. Every property has an anchor, a global name. Two spaces mean the same thing where their anchors match. A Task has no status field. Its state comes from the flow.

<div class="pb"></div>

### Flow: how a Task is delivered

![Flow](figures/sdna-flow.svg)

A flow is a tree of states and transitions. Each transition says who may make it. Some need a consensus, for example two reviewers.

A move writes nothing directly. Members sign proposals and votes. Every peer reduces them to the same state. At the end, anyone may mint a signed receipt.

<div class="pb"></div>

### View: the board

![Board](figures/sdna-board.svg)

A view is a tree too. It names what it shows: here, every run of the Delivery flow, one column per state.

The scope does not draw it. An adapter compiles it to We, to a Moss tool, or to anything else. Drop a card on "done": the view asks the scope what is possible, and emits a vote. The card moves when the run is reduced, not when it is dropped.

<div class="pb"></div>

## 5 · What lives where

![What lives where](figures/sdna-overview.svg)

A **bundle** holds definitions only: shapes, flows, views. It is signed and can be shared between spaces.

The **space** holds its own parts: who holds which role, its policy, the runs, its theme, and the data.

The bundle names role slots, such as `@REVIEWER`. The space fills them with its own members. So the same bundle works in many spaces.

<div class="pb"></div>

## 6 · Why trees make the spec implementable by others

<div class="fig big">
<div class="fl"><div class="bx v"><b class="t">Interfaces</b>We · AI agents · test runner</div></div>
<div class="down">one abstract interface: the five signals, as trees</div>
<div class="fl">
<div class="bx a"><b class="t">AD4M adapter</b>trees ↔ links, SHACL, SPARQL<small>the executor is unchanged</small></div>
<div class="bx a"><b class="t">Moss adapter</b>trees ↔ Holochain tools<small>inside real Moss</small></div>
<div class="bx x"><b class="t">Reference scope</b>in memory<small>the executable definition</small></div>
<div class="bx x"><b class="t">Your implementation</b>any store, any runtime<small>no Ceptr VM needed</small></div>
</div>
<div class="down">all checked against the same files</div>
<div class="fl"><div class="bx g"><b class="t">Conformance vectors</b>74 JSON files. Each one: send these trees, expect these trees. An adapter says in DESCRIBE what it cannot do yet. The runner skips exactly those.</div></div>
</div>

**Working today:** We runs on AD4M. The same We runs inside real Moss.

Nobody has to run another implementation's code. They only exchange the same trees and read the same patterns.

<div class="pb"></div>

## 7 · What's next

<div class="next">
<div class="bx b"><b class="t">Run the AD4M adapter against the real executor</b>Today it runs against a fake perspective. Flows next.</div>
<div class="bx g"><b class="t">A group that signs as one agent</b>Design how a social organism proves a statement to outsiders.</div>
<div class="bx v"><b class="t">Views with James</b>The view format is his ground. Compile one board to We and to Moss.</div>
<div class="bx a"><b class="t">Roles and policy</b>Iterate Part B of the Social DNA spec: grants, the policy tree, "what can I do here?".</div>
<div class="bx x"><b class="t">Upstream to Ceptr</b>Offer provenance and global anchors to ceptr-js and ceptr-rs.</div>
</div>

<p class="foot">Full texts: <code>spec/draft/spec.md</code> (main spec), <code>spec/API.md</code>, and the Social DNA bundle draft <code>sdna-bundle.md</code>.</p>
