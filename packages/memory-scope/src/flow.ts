/**
 * flow.ts — flow runs and derived state for the memory scope.
 *
 * A RUN is an instance's ride through a FLOW: the definition is installed
 * social DNA (EMIT CREATE(FLOW …)), the run is started with
 * EMIT CREATE(RUN(FLOW "n", INSTANCE <addr>)) and moved by PROPOSE /
 * ACCEPT / REJECT statements. The current state is NEVER stored — it
 * is derived by folding the run's proposals (spec: "the state of a
 * flow run is computed, not stored").
 *
 * The fold follows AD4M's order rule: walk from the first state and,
 * out of each state, take the declared edge that reached its
 * CONSENSUS_RULE earliest — the n-th distinct eligible author
 * (proposer plus ACCEPT authors, filtered through FROM_ROLE), timed
 * by each author's own statement, floored at the walk's arrival.
 * The target's REQUIRES must also match the instance now. See
 * `foldRun` and @ad4m-spec/core `flow-fold.ts`.
 */

import { type Tree, type TreeValue, t, cloneTree, SD, initialFlowState, flowStateOf, flowTransition, foldFlowRun } from '@ad4m-spec/core';
import type { FoldAtom } from '@ad4m-spec/core';
import type { FlowDef, FlowStateDef, FlowTransitionDef } from '@ad4m-spec/core';

export interface StoredFlow {
  name: string;
  symbol: string;
  def: FlowDef;
  tree: Tree;
}

export interface StoredVote {
  author: string;
  time: string;
}

export interface StoredProposal {
  id: string;
  /** The state the run was in when the proposal was made. */
  fromState: string;
  toState: string;
  proposer: string;
  time: string;
  seq: number;
  rationale?: TreeValue;
  outputs?: Tree;
  acceptedBy: StoredVote[];
}

export interface StoredRun {
  address: string;
  flowSymbol: string;
  instance: string;
  starter: string;
  time: string;
  seq: number;
  proposals: StoredProposal[];
  /** Proposal ids whose transition ACTIONS already ran — a write
   *  runs once per firing proposal, not once per state visit. */
  firedActions?: string[];
}

/** Distinct authors that count for a proposal: proposer + accepters. */
export function proposalVoters(p: StoredProposal): string[] {
  const voters = [p.proposer];
  for (const a of p.acceptedBy) {
    if (!voters.includes(a.author)) voters.push(a.author);
  }
  return voters;
}

/** Does `state`'s consensus rule count the voters through? */
export function consensusMet(
  state: FlowStateDef,
  voters: string[],
  roleOk: (author: string, rolePattern: string) => boolean,
): boolean {
  const rule = state.consensus;
  if (rule === undefined) return voters.length >= 1;
  const eligible = rule.fromRole === undefined
    ? voters : voters.filter(v => roleOk(v, rule.fromRole!));
  return eligible.length >= rule.n;
}

/** A transition the fold passed through, with the proposal that
 *  carried it — the pair whose ACTIONS run on the move. */
export interface FiredTransition {
  transition: FlowTransitionDef;
  proposal: StoredProposal;
}

export interface RunFold {
  state: string;
  fired: FiredTransition[];
}

/**
 * Fold the run's proposals → current state name + the transitions
 * that fired getting there. AD4M's order rule (`foldFlowRun` in
 * @ad4m-spec/core, mirrored from the executor's
 * `flow_instance/fold/mod.rs`): walk from the first state; out of each
 * state take the declared edge whose quorum settled EARLIEST by the
 * voters' own timestamps; quorum belongs to the edge, pooled over its
 * proposals. Creation order of proposals plays no part. memory-scope
 * adds one gate the executor's fold lacks: the target's REQUIRES must
 * hold now. Where the earliest edge would foreclose another settled
 * one, the walk stops (contention) and the state stays put.
 */
export function foldRun(
  run: StoredRun,
  flow: StoredFlow,
  requiresOk: (pattern: string) => boolean,
  roleOk: (author: string, rolePattern: string) => boolean,
): RunFold {
  const genesis = initialFlowState(flow.def) ?? '';
  const atoms: FoldAtom[] = run.proposals.map(p => {
    const role = flowStateOf(flow.def, p.toState)?.consensus?.fromRole;
    const votes = [{ did: p.proposer, at: p.time },
      ...p.acceptedBy.map(a => ({ did: a.author, at: a.time }))];
    return {
      uri: p.id, fromState: p.fromState, toState: p.toState,
      votes: role === undefined ? votes : votes.filter(v => roleOk(v.did, role)),
    };
  });
  const result = foldFlowRun({
    genesis,
    transitions: flow.def.transitions,
    atoms,
    ruleFor: to => {
      const st = flowStateOf(flow.def, to);
      return { n: st?.consensus?.n ?? 1 };
    },
    edgeOpen: (_from, to) => {
      const st = flowStateOf(flow.def, to);
      if (st === undefined) return false;
      return st.requires === undefined || requiresOk(st.requires);
    },
  });
  const fired: FiredTransition[] = [];
  for (const e of result.settled) {
    const tr = flowTransition(flow.def, e.fromState, e.toState);
    // the firing proposal (whose proposer signs ACTION writes): the
    // first of the edge's counted atoms, by the fold's own sort.
    const proposal = run.proposals.find(p => p.id === e.atomUris[0]);
    if (tr !== undefined && proposal !== undefined) fired.push({ transition: tr, proposal });
  }
  return { state: result.state, fired };
}

export function deriveRunState(
  run: StoredRun,
  flow: StoredFlow,
  requiresOk: (pattern: string) => boolean,
  roleOk: (author: string, rolePattern: string) => boolean,
): string {
  return foldRun(run, flow, requiresOk, roleOk).state;
}

/** The derived RUN tree an ASK `/RUN(…)` matches:
 *  `RUN {prov} ( FLOW, STATE, INSTANCE, *PROPOSAL( TO_STATE, PROPOSER,
 *  *ACCEPTED_BY {prov}, FROM_STATE, ID, ?RATIONALE, ?OUTPUTS ),
 *  *OPEN_TRANSITION( ACTION_NAME, TO_STATE, MAY_PROPOSE, ?MAY_ACCEPT ) )`.
 *
 *  An `OPEN_TRANSITION` per transition whose FROM_STATE is the current
 *  state — the spec's "what can I do here" answer (draft section 8,
 *  the form is open). `MAY_PROPOSE` is always present (any agent's
 *  proposal is a statement; the fold decides). `MAY_ACCEPT` is the
 *  viewer-dependent bit: present when `viewer.mayAccept` — or no
 *  viewer at all — says the asking agent satisfies the target
 *  state's FROM_ROLE (absent rule: anyone may accept). */
export function runTree(
  run: StoredRun,
  flow: StoredFlow,
  current: string,
  viewer?: { mayAccept: (toState: string) => boolean },
): Tree {
  const kids: Tree[] = [
    t(SD.FLOW, flow.name),
    t(SD.STATE, current),
    t('INSTANCE', run.instance),
  ];
  for (const p of run.proposals) {
    const pkids: Tree[] = [
      t(SD.TO_STATE, p.toState),
      t(SD.PROPOSER, p.proposer),
      ...p.acceptedBy.map(a => ({
        symbol: SD.ACCEPTED_BY, value: a.author,
        provenance: { author: a.author, time: a.time },
      })),
      t(SD.FROM_STATE, p.fromState),
      t('ID', p.id),
    ];
    if (p.rationale !== undefined) pkids.push(t(SD.RATIONALE, p.rationale));
    if (p.outputs !== undefined) pkids.push(t(SD.OUTPUTS, undefined, cloneTree(p.outputs)));
    kids.push({
      symbol: SD.PROPOSAL,
      provenance: { author: p.proposer, time: p.time },
      children: pkids,
    });
  }
  for (const tr of flow.def.transitions) {
    if (tr.fromState !== current) continue;
    const tk: Tree[] = [
      t(SD.ACTION_NAME, tr.actionName),
      t(SD.TO_STATE, tr.toState),
      t(SD.MAY_PROPOSE),
    ];
    if (viewer === undefined || viewer.mayAccept(tr.toState)) {
      tk.push(t(SD.MAY_ACCEPT));
    }
    kids.push(t(SD.OPEN_TRANSITION, undefined, ...tk));
  }
  return { symbol: SD.RUN, children: kids, provenance: { author: run.starter, time: run.time } };
}
