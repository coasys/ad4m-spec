/**
 * flow-fold.ts — the order rule of a flow run, as AD4M's executor has it.
 *
 * Pure, no I/O. A scope hands in the run's proposals ("atoms") with
 * their already-eligible votes; this walks from the first state and,
 * out of each state, takes the declared edge that reached quorum
 * EARLIEST, measured by the voters' own timestamps. State is a function
 * of the votes present now: retract the vote that settled an edge and
 * the walk no longer takes it.
 *
 * Mirrored from coasys/ad4m `origin/dev` @ 9088ada10,
 * `rust-executor/src/perspectives/flow_instance/fold/mod.rs`:
 *   - `fold`        L214-238  walk from genesis; `after` = "" at genesis
 *   - `settle`      L268-311  rank candidates by (parsed instant,
 *                             settled_at string, to_state, first atom
 *                             uri) L288-295; contention L299-307
 *   - `settle_edge` L344-401  unconsumed atoms on from→to L362-366;
 *                             unreadable rule admits nothing L354-361
 *   - `settle_pool` L407-481  sort votes by (instant, voter, did, uri,
 *                             at) L439-441; count distinct voters to n
 *                             L447-462; floor max(nth, after) L470-473
 *   - `quorum`      fold/rule.rs L77-79  (n > 0 && voters >= n)
 *   - `feasibly_reachable` fold/reachability.rs L57-100
 * Not mirrored: the terminal-edge split by outputs commitment
 * (fold/mod.rs L368-400) — see spec/NOTES.md.
 */

/** One vote that already passed the edge's role filter. */
export interface FoldVote {
  did: string;
  /** The voter's own timestamp (RFC 3339 / ISO 8601). */
  at: string;
}

/** One proposal on one edge, with its eligible votes (proposer first). */
export interface FoldAtom {
  uri: string;
  fromState: string;
  toState: string;
  votes: FoldVote[];
}

/** The rule governing entry into a state; `'refused'` when it could not
 *  be read (no edge into it settles). Absent rule → `{ n: 1 }`. */
export type FoldRule = { n: number } | 'refused';

export interface FoldSettledEdge {
  fromState: string;
  toState: string;
  settledAt: string;
  /** Atoms whose votes were counted, sorted. */
  atomUris: string[];
  /** Distinct voters that made the quorum, sorted. */
  voters: string[];
}

export interface FoldContention {
  fromState: string;
  /** Ranked as earliest-wins would rank them; [0] would have won. */
  candidates: FoldSettledEdge[];
}

export interface FoldResult {
  state: string;
  settled: FoldSettledEdge[];
  contested?: FoldContention;
}

export interface FoldInput {
  genesis: string;
  transitions: { fromState: string; toState: string }[];
  atoms: FoldAtom[];
  ruleFor: (toState: string) => FoldRule;
  /** Extra per-edge gate a scope may add (memory-scope: REQUIRES now).
   *  The executor's fold has none. Default: open. */
  edgeOpen?: (fromState: string, toState: string) => boolean;
}

const instant = (s: string): number | undefined => {
  if (s === '') return undefined;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? undefined : ms;
};

/** Rust `Ord` on `String` is byte order; for the ASCII names and URIs
 *  used here that equals JS code-unit order. */
const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function foldFlowRun(input: FoldInput): FoldResult {
  let state = input.genesis;
  let after = ''; // "" parses as no instant: no floor at genesis (L216)
  const settled: FoldSettledEdge[] = [];
  for (;;) {
    const r = settle(state, after, input, settled);
    if (r === undefined) return { state, settled };
    if ('candidates' in r) return { state, settled, contested: r };
    state = r.toState;
    after = r.settledAt;
    settled.push(r);
  }
}

function settle(
  state: string, after: string, input: FoldInput, consumed: FoldSettledEdge[],
): FoldSettledEdge | FoldContention | undefined {
  const candidates: FoldSettledEdge[] = [];
  for (const t of input.transitions) {
    if (t.fromState !== state) continue;
    const e = settleEdge(state, t.toState, after, input, consumed);
    if (e !== undefined) candidates.push(e);
  }
  // fold/mod.rs L288-295
  const key = (e: FoldSettledEdge): number => instant(e.settledAt) ?? Number.POSITIVE_INFINITY;
  candidates.sort((a, b) =>
    (key(a) - key(b))
    || cmpStr(a.settledAt, b.settledAt)
    || cmpStr(a.toState, b.toState)
    || cmpStr(a.atomUris[0] ?? '', b.atomUris[0] ?? ''));
  if (candidates.length === 0) return undefined;
  const winner = candidates[0].toState;
  // fold/mod.rs L299-302: stop only when the earliest edge forecloses another
  const forecloses = candidates.slice(1)
    .some(loser => !feasiblyReachable(input, winner, loser.toState));
  if (forecloses) return { fromState: state, candidates };
  return candidates[0];
}

function settleEdge(
  from: string, to: string, after: string, input: FoldInput, consumed: FoldSettledEdge[],
): FoldSettledEdge | undefined {
  const rule = input.ruleFor(to);
  if (rule === 'refused') return undefined;
  if (input.edgeOpen !== undefined && !input.edgeOpen(from, to)) return undefined;
  const atoms = input.atoms.filter(a =>
    a.fromState === from && a.toState === to
    && !consumed.some(e => e.atomUris.includes(a.uri)));
  return settlePool(from, to, after, rule.n, atoms);
}

function settlePool(
  from: string, to: string, after: string, n: number, atoms: FoldAtom[],
): FoldSettledEdge | undefined {
  const pooled: { ms: number; vote: FoldVote; uri: string }[] = [];
  for (const a of atoms) {
    for (const vote of a.votes) {
      const ms = instant(vote.at);
      if (ms === undefined) continue; // a vote that cannot be placed in time cannot count
      pooled.push({ ms, vote, uri: a.uri });
    }
  }
  // fold/mod.rs L439-441 (voter == did here: no person layer)
  pooled.sort((a, b) =>
    (a.ms - b.ms)
    || cmpStr(a.vote.did, b.vote.did)
    || cmpStr(a.uri, b.uri)
    || cmpStr(a.vote.at, b.vote.at));
  const voters: string[] = [];
  const atomUris: string[] = [];
  let nth: { ms: number; at: string } | undefined;
  for (const p of pooled) {
    if (voters.includes(p.vote.did)) continue;
    voters.push(p.vote.did);
    if (!atomUris.includes(p.uri)) atomUris.push(p.uri);
    if (n > 0 && voters.length >= n) { nth = { ms: p.ms, at: p.vote.at }; break; }
  }
  if (nth === undefined) return undefined;
  atomUris.sort(cmpStr);
  voters.sort(cmpStr);
  const afterMs = instant(after);
  const settledAt = afterMs !== undefined && afterMs > nth.ms ? after : nth.at;
  return { fromState: from, toState: to, settledAt, atomUris, voters };
}

/** fold/reachability.rs L57-100: `to` reachable from `from` through hops
 *  that each carry an atom with at least one admitted vote; a hop into a
 *  state whose rule is refused is no route. Consumed atoms count. */
function feasiblyReachable(input: FoldInput, from: string, to: string): boolean {
  if (from === to) return true;
  const seen = [from];
  const frontier = [from];
  while (frontier.length > 0) {
    const state = frontier.pop()!;
    for (const t of input.transitions) {
      if (t.fromState !== state) continue;
      if (input.ruleFor(t.toState) === 'refused') continue;
      const hop = input.atoms.some(a =>
        a.fromState === state && a.toState === t.toState && a.votes.length > 0);
      if (!hop) continue;
      if (t.toState === to) return true;
      if (!seen.includes(t.toState)) { seen.push(t.toState); frontier.push(t.toState); }
    }
  }
  return false;
}
