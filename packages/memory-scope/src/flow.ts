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
 * The fold: proposals in creation order; a proposal fires when its
 * recorded FROM_STATE is the current state, the target state's
 * REQUIRES pattern still matches the instance, and the target's
 * CONSENSUS_RULE counts enough distinct authors — proposer plus
 * ACCEPT authors, filtered through the FROM_ROLE pattern when the
 * rule names one. After a fire the scan continues from the next
 * proposal (a run can hop several states in one fold).
 */

import { type Tree, type TreeValue, t, cloneTree, SD, initialFlowState, flowStateOf, flowTransition } from '@ad4m-spec/core';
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
 * that fired getting there. Single left-to-right pass: a proposal
 * fires when, reached in creation order, its FROM_STATE is the
 * current state and the target's guard + consensus hold right now.
 * Unfired proposals stay open — a later re-derive (new votes) can
 * pick them up.
 */
export function foldRun(
  run: StoredRun,
  flow: StoredFlow,
  requiresOk: (pattern: string) => boolean,
  roleOk: (author: string, rolePattern: string) => boolean,
): RunFold {
  let current = initialFlowState(flow.def) ?? '';
  const fired: FiredTransition[] = [];
  for (const p of run.proposals) {
    if (p.fromState !== current) continue;
    const toState = flowStateOf(flow.def, p.toState);
    if (toState === undefined) continue;
    if (toState.requires !== undefined && !requiresOk(toState.requires)) continue;
    if (!consensusMet(toState, proposalVoters(p), roleOk)) continue;
    const tr = flowTransition(flow.def, current, p.toState);
    if (tr !== undefined) fired.push({ transition: tr, proposal: p });
    current = p.toState;
  }
  return { state: current, fired };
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
