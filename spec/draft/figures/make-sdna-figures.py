#!/usr/bin/env python3
"""Writes the SVG figures of sdna-bundle.md (figures/sdna-*.svg).

Hand-placed boxes and arrows, no layout engine. Colours follow style.css / API.pdf:
blue = shapes, green = flows, purple = views, amber = the space's own parts,
grey = scope and host. Run from anywhere:  python3 make-sdna-figures.py
"""
import os
from xml.sax.saxutils import escape

HERE = os.path.dirname(os.path.abspath(__file__))
INK, HEAD, MUTED = "#1d2a44", "#2f4fa0", "#5b6b88"
C = {  # stroke, fill, title colour
    "b": ("#5b7fd6", "#eef4ff", "#2f4fa0"),
    "g": ("#3aa46b", "#f1fbf6", "#23794c"),
    "v": ("#8a63c9", "#f7f2fd", "#6a44a8"),
    "a": ("#e0a13a", "#fff8ec", "#96650f"),
    "x": ("#9aa4b8", "#f2f3f7", "#1d2a44"),
    "r": ("#c9584c", "#fdf1f0", "#a2392f"),
    "w": ("#c9d4ea", "#ffffff", "#1d2a44"),
}
SANS = "Inter, 'DejaVu Sans', Arial, sans-serif"
MONO = "'DejaVu Sans Mono', Menlo, monospace"


class Svg:
    def __init__(self, w, h):
        self.w, self.h, self.o = w, h, []

    def rect(self, x, y, w, h, k="w", r=8, sw=1.4, dash=None):
        s, f, _ = C[k]
        d = f' stroke-dasharray="{dash}"' if dash else ""
        self.o.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{f}" stroke="{s}" stroke-width="{sw}"{d}/>')

    def text(self, x, y, t, size=12, k=None, color=INK, bold=False, mono=False, anchor="start", italic=False):
        if k:
            color = C[k][2]
        fam = MONO if mono else SANS
        wt = ' font-weight="700"' if bold else ""
        it = ' font-style="italic"' if italic else ""
        self.o.append(f'<text x="{x}" y="{y}" font-family="{fam}" font-size="{size}" fill="{color}" text-anchor="{anchor}"{wt}{it}>{escape(t)}</text>')

    def box(self, x, y, w, h, k, title, lines=(), size=12, mono_lines=True, r=8, sw=1.4, dash=None, center=False):
        self.rect(x, y, w, h, k, r, sw, dash)
        tx = x + w / 2 if center else x + 9
        a = "middle" if center else "start"
        self.text(tx, y + 17, title, size=size, k=k, bold=True, anchor=a)
        for i, l in enumerate(lines):
            self.text(tx, y + 17 + (i + 1) * (size + 3), l, size=size - 2, color=INK if mono_lines else MUTED, mono=mono_lines, anchor=a)

    def arrow(self, pts, color=HEAD, sw=1.5, dash=None, head=True):
        d = "M" + " L".join(f"{x},{y}" for x, y in pts)
        da = f' stroke-dasharray="{dash}"' if dash else ""
        mk = ' marker-end="url(#ah)"' if head else ""
        self.o.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{sw}"{da}{mk}/>')

    def curve(self, d, color=HEAD, sw=1.5, dash=None):
        da = f' stroke-dasharray="{dash}"' if dash else ""
        self.o.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{sw}"{da} marker-end="url(#ah)"/>')

    def save(self, name):
        head = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.w}" height="{self.h}" viewBox="0 0 {self.w} {self.h}">'
                f'<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
                f'<path d="M0,0 L10,5 L0,10 z" fill="{HEAD}"/></marker></defs>'
                f'<rect width="100%" height="100%" fill="#ffffff"/>')
        with open(os.path.join(HERE, name), "w") as f:
            f.write(head + "\n".join(self.o) + "</svg>\n")


def overview():
    s = Svg(760, 440)
    s.rect(6, 10, 748, 330, "x", r=14, sw=2)
    s.text(26, 34, "PERSPECTIVE", 14, bold=True)
    s.text(140, 34, "one agent's copy of a shared space", 12, color=MUTED)
    # bundles
    s.rect(26, 48, 400, 200, "w", r=12, sw=1.6)
    s.text(40, 70, "BUNDLE *", 13, bold=True, color=HEAD)
    s.text(118, 70, "definitions only · signed · installed, or the local bundle", 10.5, color=MUTED)
    s.box(40, 84, 116, 86, "b", "SHAPE", ["what a thing is", "PROPERTY", "RELATION", "ANCHOR"], mono_lines=False)
    s.box(166, 84, 116, 86, "g", "FLOW", ["how it moves", "STATE", "TRANSITION", "ON_COMPLETE"], mono_lines=False)
    s.box(292, 84, 120, 86, "v", "VIEW, FRAGMENT", ["how it is shown", "FOR", "BODY"], mono_lines=False)
    s.box(40, 182, 372, 52, "w", "NEEDS_ROLE  (role slots)", ["@REVIEWER, @LEAD … named by flows, filled by the space's wiring"], mono_lines=False)
    s.arrow([(166, 160), (157, 160)])  # flow -> shape (FOR)
    s.arrow([(292, 160), (283, 160)])
    s.text(226, 248 - 6, "flows and views name a shape in FOR", 9.5, color=MUTED, anchor="middle")
    # space parts
    s.rect(440, 48, 306, 200, "a", r=12, sw=1.6)
    s.text(454, 70, "The space's own parts", 13, k="a", bold=True)
    s.text(454, 86, "data, never in a bundle", 10.5, color=MUTED)
    items = [("Role, RoleGrant", "positions, who holds them"),
             ("Policy", "who may write what, in versions"),
             ("Wiring", "bundle slots → the space's roles"),
             ("RUN", "one flow on one instance"),
             ("THEME", "how views look"),
             ("instances", "the data itself")]
    for i, (a, b) in enumerate(items):
        y = 106 + i * 23
        s.text(452, y, a, 11, bold=True, mono=True)
        s.text(560, y, b, 10, color=MUTED)
    # scope
    s.rect(26, 262, 710, 64, "x", r=10, sw=1.8)
    s.text(40, 284, "SCOPE", 13, bold=True)
    s.text(96, 284, "runs everything: answers ASK, judges every EMIT by policy and flows, reduces runs, computes /CAN", 11)
    s.text(96, 304, "both sides above feed it: definitions from bundles, rules and data from the space", 10.5, color=MUTED)
    s.arrow([(226, 248), (226, 260)])
    s.arrow([(588, 248), (588, 260)])
    # host + view
    s.box(26, 356, 250, 62, "v", "HOST draws a VIEW", ["We, the Coasys app, an AI agent"], mono_lines=False)
    s.arrow([(276, 372), (320, 372), (320, 330)])
    s.text(328, 352, "ASK", 10.5, mono=True, color=HEAD, bold=True)
    s.text(328, 366, "LIVE · /CAN", 10, mono=True, color=HEAD)
    s.arrow([(276, 390), (420, 390), (420, 330)])
    s.text(428, 352, "EMIT <OP>", 10.5, mono=True, color=HEAD, bold=True)
    s.text(428, 366, "judged, signed", 10, color=MUTED)
    s.arrow([(580, 330), (580, 410), (278, 410)])
    s.text(588, 352, "MATCHES", 10.5, mono=True, color=HEAD, bold=True)
    s.text(588, 366, "ACTION ( OP … )", 10, mono=True, color=HEAD)
    s.save("sdna-overview.svg")


def shape():
    s = Svg(760, 330)
    s.box(20, 20, 230, 64, "b", 'SHAPE  NAME "Task"', ["ANCHOR <…/task#Task>", "the class"], mono_lines=True)
    rows = [("PROPERTY", '"title"', "string, REQUIRED", "<https://schema.org/name>", "written"),
            ("PROPERTY", '"pr"', "address", "<…/task#Task.pr>", "derived"),
            ("PROPERTY", '"due"', "time", "<…/task#Task.due>", "derived"),
            ("RELATION", '"assignee"', "Agent, ONE", "<…/task#Task.assignee>", "derived"),
            ("RELATION", '"comments"', "Comment, MANY", "<…/task#Task.comments>", "derived")]
    for i, (kind, name, typ, anc, how) in enumerate(rows):
        y = 104 + i * 42
        s.arrow([(50, 84), (50, y + 17), (84, y + 17)], head=True)
        s.rect(86, y, 300, 34, "b" if kind == "PROPERTY" else "w", r=6)
        s.text(96, y + 22, kind, 11, bold=True, k="b", mono=True)
        s.text(178, y + 22, name, 11.5, bold=True, mono=True)
        s.text(270, y + 22, typ, 10.5, color=MUTED)
        dash = None if how == "written" else "4 3"
        s.arrow([(386, y + 17), (420, y + 17)], color=C["b"][0], dash=dash)
        s.rect(422, y + 2, 236, 30, "w", r=15, dash=dash)
        s.text(434, y + 22, anc, 10.5, mono=True)
        s.text(666, y + 22, how, 10, color=MUTED, italic=True)
    s.text(290, 40, "anchor = global name (an IRI). Two shapes mean the same", 10.5, color=MUTED)
    s.text(290, 56, "thing where their anchors match, symbol by symbol.", 10.5, color=MUTED)
    s.text(290, 76, "dashed = derived: namespace N + Task + . + name", 10.5, color=MUTED)
    s.text(20, 322, "Pattern /TASK(TITLE, ?PR, ?DUE, …) finds instances by anchors and structure. No status field: state comes from the run.", 10.5, color=INK)
    s.save("sdna-shape.svg")


def flow():
    s = Svg(760, 350)
    s.text(20, 24, 'FLOW "Delivery"  FOR /TASK', 13, bold=True, k="g", mono=True)
    states = [("todo", "INITIAL", 20), ("in progress", "", 190), ("review", "REQUIRES /TASK(PR)", 360), ("done", "FINAL", 560)]
    for name, tag, x in states:
        k = "g"
        s.rect(x, 70, 130, 48, k, r=24, sw=2.4 if tag == "FINAL" else 1.6)
        s.text(x + 65, 92, name, 12.5, bold=True, anchor="middle")
        if tag:
            s.text(x + 65, 108, tag, 9.5, color=MUTED, anchor="middle", mono=True)
    # transitions
    def edge(x1, x2, lab, sub):
        s.arrow([(x1, 94), (x2 - 2, 94)], color=C["g"][0], sw=1.8)
        s.text((x1 + x2) / 2, 60, lab, 11, bold=True, anchor="middle", k="g")
        s.text((x1 + x2) / 2, 140, sub, 9.5, anchor="middle", mono=True, color=MUTED)
    edge(150, 190, "start", "BY @MEMBER")
    edge(320, 360, "submit", "BY $this/ASSIGNEE")
    edge(490, 560, "approve", "")
    # consensus box under approve
    s.rect(330, 160, 200, 66, "a", r=8)
    s.text(340, 178, "CONSENSUS", 10.5, bold=True, k="a", mono=True)
    s.text(340, 194, "AT_LEAST 2, OF @REVIEWER", 10, mono=True)
    s.text(340, 214, "votes: alice ✓  bob ✓  dan (no count)", 9, color=C["g"][2])
    s.arrow([(505, 160), (505, 100)], color=C["a"][0], dash="3 3")
    # dropped
    s.rect(330, 262, 130, 44, "g", r=22, sw=2.4)
    s.text(395, 282, "dropped", 12.5, bold=True, anchor="middle")
    s.text(395, 297, "FINAL", 9.5, color=MUTED, anchor="middle", mono=True)
    s.arrow([(85, 118), (85, 284), (328, 284)], color=C["g"][0], dash="5 3")
    s.text(96, 240, "drop  FROM *", 11, bold=True, k="g")
    s.text(96, 256, "ALL_OF(AT_LEAST 1 OF @LEAD,", 9, mono=True, color=MUTED)
    s.text(96, 268, "       NO_VETO OF @MEMBER)", 9, mono=True, color=MUTED)
    # receipt + writes
    s.arrow([(625, 118), (625, 156)], color=HEAD)
    s.box(560, 158, 190, 62, "x", "FLOW_RECEIPT", ["{by: the minter, anyone}", "STATE \"done\", EVIDENCE"], size=11)
    s.arrow([(655, 220), (655, 244)], color=HEAD)
    s.box(560, 246, 190, 62, "b", "ON_COMPLETE WRITES", ["UPDATE $this DONE_AT", "DERIVED_FROM <receipt>"], size=11)
    s.text(20, 334, "Moves write nothing: the run's state is reduced from signed proposals and votes. At a FINAL state anyone may mint", 10.5)
    s.text(20, 348, "the receipt; it and the completion writes land in one batch, signed by the minter. Readers refold the evidence.", 10.5)
    s.save("sdna-flow.svg")


def levels():
    s = Svg(760, 360)
    s.rect(14, 14, 380, 330, "x", r=12, sw=1.8)
    s.text(28, 36, "APP", 13, bold=True)
    s.text(70, 36, "chrome around all spaces", 10.5, color=MUTED)
    s.rect(30, 48, 348, 284, "a", r=10)
    s.text(44, 68, "SPACE", 13, bold=True, k="a")
    s.text(100, 68, "layout of one space", 10.5, color=MUTED)
    s.rect(44, 80, 74, 240, "w", r=6, dash="4 3")
    s.text(81, 100, "SLOT", 10, anchor="middle", mono=True, color=MUTED)
    s.text(81, 114, '"side"', 10, anchor="middle", mono=True, color=MUTED)
    s.rect(128, 80, 238, 240, "v", r=8)
    s.text(140, 100, "VIEW", 13, bold=True, k="v")
    s.text(186, 100, 'SLOT "main"', 10.5, mono=True, color=MUTED)
    s.text(140, 116, "FOR FLOW *  ·  FOR EACH /TASK", 10, mono=True)
    for i in range(2):
        y = 128 + i * 96
        s.rect(140, y, 214, 86, "w", r=6)
        s.text(150, y + 18, "FRAGMENT", 11.5, bold=True, k="v")
        s.text(222, y + 18, "FOR /TASK", 10, mono=True)
        s.text(150, y + 34, "$this/TITLE …", 10, mono=True, color=MUTED)
        s.rect(150, y + 44, 194, 34, "v", r=5, dash="3 2")
        s.text(160, y + 65, "FRAGMENT  FOR RUN", 10, bold=True, k="v")
    # FOR table
    x0 = 414
    s.text(x0, 36, "The four FOR forms", 13, bold=True, color=HEAD)
    rows = [("FOR /TASK", "fragment", "one instance", "$this"),
            ("FOR EACH /TASK", "view", "a set of instances", "$all"),
            ('FOR FLOW "Delivery"', "view", "runs of one flow", "$flow"),
            ("FOR FLOW *", "view", "runs of any flow", "$flow"),
            ("FOR RUN", "fragment", "one run: state, votes,", "$run")]
    for i, (f, lvl, what, b) in enumerate(rows):
        y = 52 + i * 52
        k = "v" if lvl == "view" else "w"
        s.rect(x0, y, 332, 44, k, r=6)
        s.text(x0 + 10, y + 18, f, 11.5, bold=True, mono=True)
        s.text(x0 + 10, y + 35, lvl + " · " + what + (" open moves" if b == "$run" else ""), 10, color=MUTED)
        s.text(x0 + 322, y + 18, b, 11.5, bold=True, mono=True, anchor="end", k="v")
    s.text(x0, 330, "All forms also bind $self and $scope.", 10.5, color=MUTED)
    s.text(x0, 316, "SHOW ( node ) draws a node with a matching fragment.", 10.5, color=MUTED)
    s.save("sdna-view-levels.svg")


def board():
    s = Svg(760, 470)
    s.text(20, 22, 'FLOW "Delivery"  STATES', 12, bold=True, k="g", mono=True)
    cols = ["todo", "in progress", "review", "done"]
    cw, gap, x0 = 142, 10, 20
    for i, c in enumerate(cols):
        x = x0 + i * (cw + gap)
        s.rect(x + 25, 32, 100, 28, "g", r=14)
        s.text(x + 75, 51, c, 11.5, bold=True, anchor="middle")
        s.arrow([(x + 75, 60), (x + 75, 80)], color=C["g"][0], dash="3 2")
        s.rect(x, 82, cw, 270, "x", r=10)
        s.text(x + 10, 101, c, 11.5, bold=True)
        s.text(x + cw - 10, 101, "Column", 9.5, color=MUTED, anchor="end")
    s.text(20 + 4 * (cw + gap) + 2, 51, "$flow/STATES/STATE", 9.5, mono=True, color=MUTED)
    s.text(20 + 4 * (cw + gap) + 2, 66, "→ one column each", 9.5, color=MUTED)

    def card(x, y, title, run_line=None, hl=False):
        h = 66 if run_line else 44
        s.rect(x + 8, y, cw - 16, h, "w", r=7, sw=2 if hl else 1.4)
        s.rect(x + 14, y + 6, cw - 28, 30, "b", r=5)
        s.text(x + 20, y + 20, title, 10.5, bold=True)
        s.text(x + 20, y + 32, "Task card · FOR /TASK", 8.5, color=MUTED)
        if run_line:
            s.rect(x + 14, y + 40, cw - 28, 20, "v", r=5)
            s.text(x + 20, y + 54, run_line, 9, k="v", bold=True)
        return h

    xs = [x0 + i * (cw + gap) for i in range(4)]
    card(xs[0], 112, "Write docs")
    card(xs[0], 164, "Fix login")
    card(xs[1], 112, "Board view")
    card(xs[2], 112, "Task #1", "approve 1 of 2", hl=True)
    card(xs[3], 112, "Release 3.4", "receipt ✓")
    # explanation callout for card anatomy
    s.text(xs[2] + 10, 200, "card = a run", 10, bold=True, color=HEAD)
    s.text(xs[2] + 10, 214, "SHOW($run/INSTANCE)", 9, mono=True)
    s.text(xs[2] + 10, 227, "  → blue: fragment", 9, color=MUTED)
    s.text(xs[2] + 10, 240, "SHOW($run)", 9, mono=True)
    s.text(xs[2] + 10, 253, "  → purple: run fragment", 9, color=MUTED)
    # drag
    s.curve(f"M{xs[2]+cw-10},150 C{xs[3]-10},150 {xs[3]+20},240 {xs[3]+40},262", color=C["r"][0] if False else HEAD, sw=2, dash="6 4")
    s.rect(xs[3] + 10, 264, cw - 20, 44, "w", r=7, dash="4 3")
    s.text(xs[3] + 71, 282, "drop here", 10.5, anchor="middle", bold=True, color=HEAD)
    s.text(xs[3] + 71, 298, "DROP_OK: /CAN has a move", 8.5, anchor="middle", color=MUTED)
    # sequence below
    y = 392
    steps = [("x", "drop", "on column \"done\""),
             ("x", "ASK /CAN", "AT <run>, TO \"done\""),
             ("g", "ACTION vote", "OP EMIT(VOTE …)"),
             ("x", "EMIT", "VOTE accept → RECEIPT")]
    sw_ = 158
    for i, (k, t, sub) in enumerate(steps):
        x = 20 + i * (sw_ + 18)
        s.box(x, y, sw_, 48, k, t, [sub], size=11.5, mono_lines=True)
        if i:
            s.arrow([(x - 16, y + 24), (x - 2, y + 24)])
    s.rect(20 + 2 * (sw_ + 18), y - 6 - 22, sw_, 22, "r", r=5)
    s.text(20 + 2 * (sw_ + 18) + 8, y - 6 - 7, "or CLOSED: REASON shown", 9.5, k="r", bold=True)
    s.text(20, 462, "The card moves when the scope reduces the run to \"done\", not when it is dropped. A propose waits for the votes.", 10.5)
    s.save("sdna-board.svg")


if __name__ == "__main__":
    overview(); shape(); flow(); levels(); board()
    print("ok")
