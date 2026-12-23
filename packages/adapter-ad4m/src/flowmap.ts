/**
 * flowmap.ts — the spec FLOW tree ↔ SHACLFlow link-set codec, and the
 * derived RUN tree an ASK `/RUN(…)` matches.
 *
 * The link layout mirrors `SHACLFlow.toLinks()` / `fromLinks()`
 * (ad4m repo, branch dev, commit 942b05b, core/src/shacl/SHACLFlow.ts):
 *
 *   {flowUri}   <rdf:type>  → ad4m://Flow
 *   {flowUri}   ad4m://flowName → literal:string:<name>
 *   {flowUri}   ad4m://inputTypes → literal:string:<JSON [names]>
 *   {flowUri}   ad4m://hasState → {stateUri}     (stateUri = `${ns}${name}.${state}`)
 *   {stateUri}  <rdf:type>  → ad4m://FlowState
 *   {stateUri}  ad4m://stateName / ad4m://stateValue → literals
 *   {stateUri}  ad4m://requires → literal:string:<JSON ModelQuery[]>
 *   {stateUri}  ad4m://consensusRule → literal:string:<JSON {n,fromRole?}>
 *   {flowUri}   ad4m://hasTransition → {transitionUri}
 *               (transitionUri = `${ns}${name}.transition/{from}/{to}/{action}`,
 *                each part RFC 3986-encoded)
 *   {trUri}     ad4m://actionName / ad4m://fromState / ad4m://toState
 *   {trUri}     ad4m://transitionActions → literal:string:<JSON actions>
 *
 * What changes hands:
 *   - spec `REQUIRES` is a pattern checked against the RUN's instance;
 *     the AD4M guard is a graph-wide `ModelQuery[]`. The translation
 *     binds it to the base with `where.id = "$flow.base"` (the
 *     executor's `id` where-key + the `$flow.base` template — both
 *     verified on the wire).
 *   - spec `FROM_ROLE` (a pattern whose capture names the DID field)
 *     maps to `fromRole: {className, didProperty, where?}` — design
 *     doc §7.2 Shape 1. Patterns with no DID capture, or more than
 *     one, refuse `not-supported`.
 *   - On the way back (DESCRIBE) REQUIRES/FROM_ROLE surface as the
 *     stored JSON verbatim — a semtrex pattern cannot be recovered
 *     from a ModelQuery (GAPS.md).
 */

import { type Tree, t, S, SD, get, type FlowDef, actionOpOf } from '@ad4m-spec/core';
import type { Ad4mLink, Ad4mShapeAction, SHACLFlowLike } from './port.js';
import { decodeLiteral, localName } from './shapes.js';

/** `encodeRFC3986URIComponent` — `encodeURIComponent` plus `!'()*`. */
export function encodeRFC3986(value: string | number | boolean): string {
  return encodeURIComponent(value)
    .replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** `Literal.from(v).toUrl()`. */
export function literalUrl(v: string | number | boolean): string {
  if (typeof v === 'boolean') return `literal:boolean:${v}`;
  if (typeof v === 'number') return `literal:number:${v}`;
  return `literal:string:${encodeRFC3986(v)}`;
}

/** `SHACLFlow.toLinks()` writes the full rdf-syntax type IRI — the
 *  executor's flow catalogue (`load_shacl_flows`) enumerates flows by it;
 *  a `rdf://type` shorthand is stored but never counted as a flow. */
export const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';

const jsonLiteral = (v: unknown): string =>
  `literal:string:${encodeRFC3986(JSON.stringify(v))}`;

export function flowUriOf(name: string, namespace: string): string {
  return `${namespace}${name}Flow`;
}
export function stateUriOf(flowName: string, namespace: string, state: string): string {
  return `${namespace}${flowName}.${state}`;
}
export function transitionUriOf(
  flowName: string, namespace: string, from: string, to: string, action: string,
): string {
  return `${namespace}${flowName}.transition/` +
    `${encodeRFC3986(from)}/${encodeRFC3986(to)}/${encodeRFC3986(action)}`;
}

// ---- FlowDef + guard translations -> SHACLFlow links ----

/** The `ModelQuery` wire shape a REQUIRES/FROM_ROLE becomes
 *  (core/src/shacl/SHACLFlow.ts `ModelQuery`). */
export interface ModelQueryJson {
  className: string;
  where?: Record<string, unknown>;
  didProperty?: string;
  [extra: string]: unknown;
}

export interface FlowGuardMap {
  /** state name → ModelQuery[] for its REQUIRES. */
  requires?: Map<string, ModelQueryJson[]>;
  /** state name → the FROM_ROLE ModelQuery inside its CONSENSUS_RULE. */
  roles?: Map<string, ModelQueryJson>;
}

/** The `AD4MAction` a spec transition ACTION maps to. Spec
 *  `ACTION( UPDATE ( INSTANCE "this", SET|ADD|REMOVE … ) )` becomes
 *  `setSingleTarget`/`addLink`/`removeLink` entries against `this`
 *  (the SHACLFlow substitution token for the run's instance). CREATE,
 *  DELETE and foreign-instance ops have no `AD4MAction` form — the
 *  installer refuses them. */
export interface ActionMapError {
  what: string;
  message: string;
}

const ACTION_OF_FIELD_OP: Record<string, string> = {
  [S.SET]: 'setSingleTarget', [S.ADD]: 'addLink', [S.REMOVE]: 'removeLink',
};

export function transitionActionsToAd4m(
  actions: Tree[],
  namespace: string,
  fieldName: (symbol: string) => string | undefined,
): { ok: true; actions: Ad4mShapeAction[] } | { ok: false; error: ActionMapError } {
  const err = (what: string, message: string) => ({ ok: false as const, error: { what, message } });
  const out: Ad4mShapeAction[] = [];
  for (const a of actions) {
    if (a.symbol !== SD.ACTION) {
      return err('FLOW/TRANSITION/ACTIONS', 'an ACTIONS child must be an ACTION tree');
    }
    const op = actionOpOf(a);
    if (op === undefined) {
      return err('FLOW/TRANSITION/ACTION', 'an ACTION wraps exactly one op');
    }
    const what = `FLOW/TRANSITION/ACTION/${op.symbol}`;
    if (op.symbol !== S.UPDATE) {
      return err('FLOW/TRANSITION/ACTION', `a ${op.symbol} action has no AD4M action form`);
    }
    if (get(op, S.INSTANCE) !== 'this') {
      return err(what, 'an UPDATE action acts on the run\'s instance: INSTANCE "this"');
    }
    for (const k of op.children ?? []) {
      const action = ACTION_OF_FIELD_OP[k.symbol];
      if (action === undefined) {
        if (k.symbol === S.INSTANCE) continue;
        return err(what, `an UPDATE action holds SET, ADD and REMOVE children, not ${k.symbol}`);
      }
      for (const f of k.children ?? []) {
        if (typeof f.value !== 'string' && typeof f.value !== 'number'
            && typeof f.value !== 'boolean') {
          return err(what, `${k.symbol} ${f.symbol} in an action needs a value`);
        }
        const name = fieldName(f.symbol);
        if (name === undefined) {
          return err(what, `no installed shape field maps to ${f.symbol}`);
        }
        out.push({
          action, source: 'this',
          predicate: `${namespace}${name}`, target: literalUrl(f.value),
        });
      }
    }
  }
  return { ok: true, actions: out };
}

/** `SHACLFlowLike` for `addFlow(name, flow)`: the `toLinks()` a
 *  `SHACLFlow` built from `def` would return, written by hand. */
export function flowDefToFlow(
  def: FlowDef, namespace: string, guards: FlowGuardMap = {},
  actionSets?: (Ad4mShapeAction[] | undefined)[],
): SHACLFlowLike {
  const flowUri = flowUriOf(def.name, namespace);
  const links: Ad4mLink[] = [
    { source: flowUri, predicate: RDF_TYPE, target: 'ad4m://Flow' },
    { source: flowUri, predicate: 'ad4m://flowName', target: literalUrl(def.name) },
  ];
  if (def.inputTypes.length > 0) {
    links.push({ source: flowUri, predicate: 'ad4m://inputTypes', target: jsonLiteral(def.inputTypes) });
  }
  for (const st of def.states) {
    const uri = stateUriOf(def.name, namespace, st.name);
    links.push({ source: flowUri, predicate: 'ad4m://hasState', target: uri });
    links.push({ source: uri, predicate: RDF_TYPE, target: 'ad4m://FlowState' });
    links.push({ source: uri, predicate: 'ad4m://stateName', target: literalUrl(st.name) });
    links.push({ source: uri, predicate: 'ad4m://stateValue', target: literalUrl(st.value) });
    const req = guards.requires?.get(st.name);
    if (req !== undefined && req.length > 0) {
      links.push({ source: uri, predicate: 'ad4m://requires', target: jsonLiteral(req) });
    }
    if (st.consensus !== undefined) {
      const rule: { n: number; fromRole?: ModelQueryJson } = { n: st.consensus.n };
      const role = st.consensus.fromRole !== undefined
        ? guards.roles?.get(st.name) : undefined;
      if (role !== undefined) rule.fromRole = role;
      links.push({ source: uri, predicate: 'ad4m://consensusRule', target: jsonLiteral(rule) });
    }
  }
  for (const [i, tr] of def.transitions.entries()) {
    const uri = transitionUriOf(def.name, namespace, tr.fromState, tr.toState, tr.actionName);
    links.push({ source: flowUri, predicate: 'ad4m://hasTransition', target: uri });
    links.push({ source: uri, predicate: RDF_TYPE, target: 'ad4m://FlowTransition' });
    links.push({ source: uri, predicate: 'ad4m://actionName', target: literalUrl(tr.actionName) });
    links.push({
      source: uri, predicate: 'ad4m://fromState',
      target: stateUriOf(def.name, namespace, tr.fromState),
    });
    links.push({
      source: uri, predicate: 'ad4m://toState',
      target: stateUriOf(def.name, namespace, tr.toState),
    });
    // ACTIONS stored as AD4MAction[] — the mapping the executor's
    // FlowTransition.actions field carries. Nothing runs them (the
    // executor does not either); the adapter does not claim it.
    links.push({
      source: uri, predicate: 'ad4m://transitionActions',
      target: jsonLiteral(actionSets?.[i] ?? []),
    });
  }
  return { flowUri, toLinks: () => links };
}

/** Link that marks a one-step flow installed from `CREATE OPERATION`, and names who may invoke it (`author`, `anyone`, or a DID). */
export const SPEC_BY = 'ad4m://specBy';

/** A `BY(FROM_ROLE …)` clause: the role's ModelQuery JSON, judged per call
 *  (grant windows + tombstones — the executor's role semantics). */
export const SPEC_BY_ROLE = 'ad4m://specByRole';

/** A W3C DID: `did:` + a method name (lowercase alpha, then
 *  alphanumerics/`.`/`_`/`-`) + `:` + a method-specific id with no
 *  whitespace, `/`, `?` or `#` ("a DID has no host and no slashes",
 *  spec.md). Anything else is malformed and refused at install. */
const DID_RE = /^did:[a-z][a-z0-9._-]*:[^\s/?#]+$/;

/**
 * `OPERATION( NAME, ON, ?REQUIRES, *BY, ACTION( UPDATE ) )` → a one-step FLOW:
 * state `open` carries the guard, state `done` is the far side, and the
 * single transition is the operation. A `BY` string is `author`/`anyone`
 * or a bare DID; a `BY` with a child must be `BY( FROM_ROLE "<pattern>" )`
 * — the form the spec defines for FLOW (spec.md CONSENSUS_RULE) — and
 * lands in `rolePatterns` for the caller to compile. A missing INSTANCE
 * on the UPDATE is the run's own instance (`"this"`).
 */
export function operationToFlowTree(
  op: Tree,
): { tree: Tree; by: string[]; rolePatterns: string[] }
 | { error: { what: string; message: string } } {
  const err = (what: string, message: string) => ({ error: { what, message } });
  const name = get(op, SD.NAME);
  const on = get(op, 'ON');
  if (typeof name !== 'string' || typeof on !== 'string') {
    return err('OPERATION', 'needs NAME and ON');
  }
  const action = (op.children ?? []).find(c => c.symbol === SD.ACTION);
  const inner = action?.children?.[0];
  if (inner === undefined || inner.symbol !== S.UPDATE) {
    return err('OPERATION/ACTION', 'ACTION wraps one UPDATE');
  }
  const req = get(op, SD.REQUIRES);
  if (req !== undefined && typeof req !== 'string') {
    return err('OPERATION/REQUIRES', 'a Semtrex string');
  }
  const by: string[] = [];
  const rolePatterns: string[] = [];
  for (const b of (op.children ?? []).filter(c => c.symbol === 'BY')) {
    const kids = (b.children ?? []).filter(c => c.symbol !== undefined);
    if (kids.length > 0) {
      if (b.value !== undefined) {
        return err('OPERATION/BY', 'a BY is a string or a FROM_ROLE child, not both');
      }
      if (kids.length !== 1 || kids[0].symbol !== SD.FROM_ROLE
          || typeof kids[0].value !== 'string') {
        return err('OPERATION/BY', 'a BY child must be one FROM_ROLE with a pattern');
      }
      rolePatterns.push(kids[0].value);
    } else {
      const v = String(b.value);
      // `?BY "anyone" | "author" | <did>…` (MOSS-CAN §1) — a bare DID
      // names the one agent it is, compared exactly at judge time.
      if (v !== 'author' && v !== 'anyone' && !DID_RE.test(v)) {
        return err('OPERATION/BY', `BY "${v}" is not "author", "anyone" or a did:<method>:<id>; a role goes BY ( FROM_ROLE "<pattern>" )`);
      }
      by.push(v);
    }
  }
  const update: Tree = (inner.children ?? []).some(c => c.symbol === S.INSTANCE)
    ? inner
    : { ...inner, children: [{ symbol: S.INSTANCE, value: 'this' }, ...(inner.children ?? [])] };
  const openKids: Tree[] = [
    { symbol: SD.NAME, value: 'open' },
    { symbol: 'VALUE', value: 0 },
  ];
  if (typeof req === 'string') openKids.push({ symbol: SD.REQUIRES, value: req });
  const tree: Tree = {
    symbol: SD.FLOW,
    children: [
      { symbol: SD.NAME, value: `${on}.${name}` },
      { symbol: SD.INPUT_TYPES, value: on },
      { symbol: SD.STATE, children: openKids },
      { symbol: SD.STATE, children: [
        { symbol: SD.NAME, value: 'done' },
        { symbol: 'VALUE', value: 1 },
      ] },
      { symbol: SD.TRANSITION, children: [
        { symbol: SD.ACTION_NAME, value: name },
        { symbol: SD.FROM_STATE, value: 'open' },
        { symbol: SD.TO_STATE, value: 'done' },
        { symbol: SD.ACTION, children: [update] },
      ] },
    ],
  };
  // No BY at all defaults to `anyone`; a BY(FROM_ROLE …) does NOT —
  // the role alone decides (a missing clause must never widen to all).
  return { tree, by: by.length > 0 || rolePatterns.length > 0 ? by : ['anyone'], rolePatterns };
}

// ---- stored links -> FLOW def tree (DESCRIBE) ----

const literalString = (target: string): string | undefined => {
  const v = decodeLiteral(target);
  return typeof v === 'string' ? v : v !== undefined && v !== null ? String(v) : undefined;
};
const literalNumber = (target: string): number | undefined => {
  const v = decodeLiteral(target);
  return typeof v === 'number' ? v : undefined;
};
const literalJson = (target: string): string | undefined => {
  const v = decodeLiteral(target);
  if (typeof v === 'string') return v;
  if (v === undefined) return undefined;
  return JSON.stringify(v);
};

/** FROM_ROLE value for a stored rule this adapter cannot read. It is no role
 *  query, so nobody may accept: dropping the rule would open the state to all. */
const UNREADABLE_RULE = '<unreadable consensus rule>';

function consensusTree(target: string): Tree {
  let rule: { n?: unknown; fromRole?: unknown } | null | undefined;
  try { rule = JSON.parse(literalJson(target) ?? ''); } catch { rule = undefined; }
  const n = rule?.n;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) {
    return t(SD.CONSENSUS_RULE, undefined, t(SD.N, 1), t(SD.FROM_ROLE, UNREADABLE_RULE));
  }
  return t(SD.CONSENSUS_RULE, undefined, t(SD.N, n),
    ...(rule!.fromRole !== undefined ? [t(SD.FROM_ROLE, JSON.stringify(rule!.fromRole))] : []));
}

/**
 * A stored SHACLFlow's links → the spec FLOW definition tree DESCRIBE
 * shows. `REQUIRES` and `FROM_ROLE` carry the stored ModelQuery JSON
 * verbatim (a pattern cannot be decoded back — GAPS.md). `inputTypes`
 * stay flow-level; `consensusRule` reads per-state or flow-level.
 */
export function linksToFlowTree(flowUri: string, links: Ad4mLink[]): Tree {
  const own = links.filter(l => l.source === flowUri);
  const bySource = new Map<string, Ad4mLink[]>();
  for (const l of links) {
    const arr = bySource.get(l.source) ?? [];
    arr.push(l);
    bySource.set(l.source, arr);
  }
  const pred = (src: string, p: string): string | undefined =>
    bySource.get(src)?.find(l => l.predicate === p)?.target;

  const kids: Tree[] = [];
  const name = literalString(pred(flowUri, 'ad4m://flowName') ?? '');
  kids.push(t(SD.NAME, name ?? localName(flowUri).replace(/Flow$/, '')));

  const itRaw = pred(flowUri, 'ad4m://inputTypes');
  if (itRaw !== undefined) {
    try {
      const types = JSON.parse(literalJson(itRaw) ?? '[]') as string[];
      for (const ty of types) kids.push(t(SD.INPUT_TYPES, ty));
    } catch { /* an unparseable inputTypes link is skipped */ }
  }

  // state URI -> name, for transition endpoints
  const stateNames = new Map<string, string>();
  for (const l of own.filter(l => l.predicate === 'ad4m://hasState')) {
    const uri = l.target;
    if (uri === undefined) continue;
    const kids2: Tree[] = [];
    const sn = literalString(pred(uri, 'ad4m://stateName') ?? '');
    if (sn !== undefined) {
      stateNames.set(uri, sn);
      kids2.push(t(SD.NAME, sn));
    }
    const sv = literalNumber(pred(uri, 'ad4m://stateValue') ?? '');
    if (sv !== undefined) kids2.push(t('VALUE', sv));
    const req = pred(uri, 'ad4m://requires');
    if (req !== undefined) kids2.push(t(SD.REQUIRES, literalJson(req) ?? req));
    // the state's own rule wins over the flow's, as in the executor's `rule_for`
    const cons = pred(uri, 'ad4m://consensusRule') ?? pred(flowUri, 'ad4m://consensusRule');
    if (cons !== undefined) kids2.push(consensusTree(cons));
    kids.push(t(SD.STATE, undefined, ...kids2));
  }
  for (const l of own.filter(l => l.predicate === 'ad4m://hasTransition')) {
    const uri = l.target;
    if (uri === undefined) continue;
    const stateOf = (p: string): string | undefined => {
      const su = pred(uri, p);
      return su !== undefined ? stateNames.get(su) ?? localName(su) : undefined;
    };
    const tk: Tree[] = [
      t(SD.ACTION_NAME, literalString(pred(uri, 'ad4m://actionName') ?? '') ?? ''),
      t(SD.FROM_STATE, stateOf('ad4m://fromState') ?? ''),
      t(SD.TO_STATE, stateOf('ad4m://toState') ?? ''),
    ];
    const acts = pred(uri, 'ad4m://transitionActions');
    if (acts !== undefined) {
      try {
        const arr = JSON.parse(literalJson(acts) ?? '[]') as unknown[];
        if (arr.length > 0) tk.push(t(SD.ACTIONS, literalJson(acts) ?? acts));
      } catch {
        tk.push(t(SD.ACTIONS, literalJson(acts) ?? acts));
      }
    }
    kids.push(t(SD.TRANSITION, undefined, ...tk));
  }
  return t(SD.FLOW, undefined, ...kids);
}

// ---- the derived RUN tree ----

/** Hydrated `FlowInstance` row (class `ad4m://FlowInstance`,
 *  `ad4m://flow/flow_uri` + `ad4m://flow/base`). */
export interface RunRow {
  id: string;
  flowUri: string;
  subject: string;
  author?: string;
  createdAt?: string;
}

/** Hydrated `FlowTransitionProposal` row with `__links.acceptedBy`. */
export interface ProposalRow {
  id: string;
  flowInstance: string;
  fromState: string;
  toState: string;
  proposer: string;
  rationale?: string;
  createdAt?: string;
  __links?: { acceptedBy?: Array<{ author: string; timestamp: string; data: { target: string }; proof?: { valid?: boolean | null }; person?: string }> };
}

/**
 * The RUN tree an ASK `/RUN(…)` matches — the same shape the memory
 * scope derives: `RUN{prov} ( FLOW, STATE, INSTANCE,
 * *PROPOSAL{prov}( TO_STATE, PROPOSER, *ACCEPTED_BY{prov}, FROM_STATE,
 * ID, ?RATIONALE ), *OPEN_TRANSITION(… ) )`. The state comes from
 * `flowStates` (the executor's own derived fold — never read off the
 * instance); `openTransitions` are built by the scope from the flow
 * definition — the "what can I do" ask the draft wants (its form is
 * open).
 */
export function runRowToTree(
  row: RunRow, flowName: string, state: string, proposals: ProposalRow[],
  openTransitions: Tree[] = [],
): Tree {
  const kids: Tree[] = [
    t(SD.FLOW, flowName),
    t(SD.STATE, state),
    t(S.INSTANCE, row.subject),
  ];
  for (const p of proposals) {
    const pkids: Tree[] = [
      t(SD.TO_STATE, p.toState),
      t(SD.PROPOSER, p.proposer),
      // a vote counts only when it is signed by the DID it names (or by
      // a device mapped to that person) and the signature verified —
      // atom/mod.rs L266: `proof.valid && (author == did || person ==
      // did)`, bots never. `__links` rows are the raw decorated links —
      // forged self-naming votes arrive here and must be filtered out.
      ...(p.__links?.acceptedBy ?? [])
        .filter(a => a.proof?.valid === true
          && (a.author === decodeLiteral(a.data.target)
            || a.person === decodeLiteral(a.data.target)))
        .map(a => ({
          symbol: SD.ACCEPTED_BY,
          value: decodeLiteral(a.data.target) as string,
          provenance: { author: a.author, time: a.timestamp },
        })),
      t(SD.FROM_STATE, p.fromState),
      t(S.ID, p.id),
    ];
    if (p.rationale !== undefined) pkids.push(t(SD.RATIONALE, p.rationale));
    kids.push({
      symbol: SD.PROPOSAL,
      provenance: { author: p.proposer, time: p.createdAt ?? '' },
      children: pkids,
    });
  }
  kids.push(...openTransitions);
  return {
    symbol: SD.RUN, children: kids,
    provenance: { author: row.author ?? '', time: row.createdAt ?? '' },
  };
}
