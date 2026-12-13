/**
 * flowguards.ts — what a stored AD4M flow can say about itself, and how
 * spec guard patterns become the executor's flow `ModelQuery` guards.
 *
 *   flowInputTypes      SHACLFlow `ad4m://inputTypes` literal → names
 *   flowDefOf           SHACLFlow links → spec `FlowDef` (via flowmap)
 *   conditionsToModelQuery
 *                       adapter where-ops → flow `PropertyCondition`s
 *   patternToFlowQuery  REQUIRES / FROM_ROLE pattern → `ModelQueryJson`
 *
 * Used by EMIT `CREATE FLOW` (install) and by `/RUN` asks (state and
 * MAY_ACCEPT derivation). The translation is one-way: DESCRIBE hands
 * the stored ModelQuery JSON back verbatim (GAPS.md, "FLOW guards").
 */

import { type Tree, type FlowDef, refusal, readFlowDef } from '@ad4m-spec/core';
import { type SemTable } from '@ad4m-spec/ceptr-binding';
import { type SHACLFlowLike } from './port.js';
import { type ShapeCatalog, decodeLiteral } from './shapes.js';
import { patternToModelQuery, type CapturePlan, type WhereClause } from './query.js';
import { linksToFlowTree, type ModelQueryJson } from './flowmap.js';
import { refusalMessage } from './errors.js';

/** The `inputTypes` a stored SHACLFlow declares (`addFlow` wrote them
 *  as one JSON literal). */
export function flowInputTypes(flow: SHACLFlowLike): string[] {
  for (const l of flow.toLinks()) {
    if (l.predicate === 'ad4m://inputTypes') {
      try {
        const v = JSON.parse(decodeLiteral(l.target) as string) as string[];
        return Array.isArray(v) ? v : [];
      } catch { return []; }
    }
  }
  return [];
}

/** Rebuild a `FlowDef` from stored SHACLFlow links (only the fields
 *  the adapter's own checks need: state names). */
export function flowDefOf(flow: SHACLFlowLike): FlowDef | undefined {
  const tree = linksToFlowTree(flow.flowUri, flow.toLinks());
  const r = readFlowDef(tree);
  return 'error' in r ? undefined : r.def;
}

/** Adapter where-ops → the `PropertyCondition` subset a flow
 *  `ModelQuery` declares — SHACLFlow.ts L32-39 lists
 *  shorthand/`equals`/`in`/`exists`/`matches`, but the executor bails
 *  on `exists`/`matches` at `where_condition` (flow_evaluator.rs L596):
 *  a guard carrying them errors, it does not mis-answer. The adapter
 *  therefore refuses what it cannot say — `{some:{}}` presence,
 *  `{contains:""}` scalar presence and every other ops form return
 *  null → `not-supported`. */
export function conditionsToModelQuery(where: WhereClause): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(where)) {
    if (v === undefined) continue;
    if (k === 'OR' || k === 'AND' || k === 'NOT') {
      const inner = Array.isArray(v)
        ? (v as WhereClause[]).map(conditionsToModelQuery)
        : [conditionsToModelQuery(v as WhereClause)];
      if (inner.some(x => x === null)) return null;
      out[k] = inner;
      continue;
    }
    if (k === 'author' || k === 'producedByFlow') return null;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      const ops = v as Record<string, unknown>;
      const keys = Object.keys(ops);
      if (keys.length === 1 && 'eq' in ops) { out[k] = { equals: ops.eq }; continue; }
      if (keys.length === 1 && 'in' in ops) { out[k] = { in: ops.in }; continue; }
      return null;
    }
    out[k] = Array.isArray(v) ? { in: v } : v;
  }
  return out;
}

type FlowQueryResult = { ok: true; value: ModelQueryJson } | { ok: false; refusal: Tree };

/**
 * A spec REQUIRES/FROM_ROLE pattern → the executor's `ModelQuery`.
 *
 * REQUIRES patterns bind to the run's instance: `where.id =
 * "$flow.base"` — the executor substitutes the token against the
 * instance. FROM_ROLE needs exactly one captured field — the
 * `didProperty` the engine reads the member DID from.
 */
export function patternToFlowQuery(
  sem: SemTable, catalog: ShapeCatalog, agent: string,
  pattern: string, kind: 'requires' | 'role',
): FlowQueryResult {
  const what = kind === 'requires' ? 'CREATE/FLOW/REQUIRES' : 'CREATE/FLOW/FROM_ROLE';
  const notSupported = (msg: string): FlowQueryResult =>
    ({ ok: false, refusal: refusal('not-supported', what, msg) });

  const tq = patternToModelQuery(sem, catalog, pattern, undefined, { agent });
  if (!tq.ok) return notSupported(refusalMessage(tq.refusal));
  if (tq.value.classNames.length !== 1) {
    return notSupported('a multi-class pattern has no ModelQuery form');
  }
  const fieldCaptures = tq.value.captures.filter(c => c.kind === 'fields' && c.props.length === 1);
  const rawWhere: WhereClause = { ...(tq.value.query.where ?? {}) };
  if (kind === 'role') dropCapturePresence(rawWhere, fieldCaptures);
  const where = conditionsToModelQuery(rawWhere);
  if (where === null) return notSupported('the pattern conditions have no ModelQuery form');

  const mq: ModelQueryJson = { className: tq.value.classNames[0] };
  if (kind === 'requires') {
    mq.where = { ...where, id: '$flow.base' };
    return { ok: true, value: mq };
  }
  if (fieldCaptures.length !== 1 || tq.value.captures.length !== 1) {
    return notSupported('a FROM_ROLE pattern needs exactly one <name:FIELD> capture');
  }
  mq.didProperty = fieldCaptures[0].props[0];
  if (Object.keys(where).length > 0) mq.where = where;
  return { ok: true, value: mq };
}

/**
 * FROM_ROLE: the one captured field names the DID carrier — the
 * executor reads `didProperty` off the hydrated row, so the capture's
 * own presence condition is not a where constraint (and has no
 * PropertyCondition form). Drop exactly the bare-presence op the
 * capture emitted (`{contains:''}` or `{some:{}}`); a real test on the
 * field (`<d:DID="x">`) stays. In place.
 */
function dropCapturePresence(where: WhereClause, fieldCaptures: CapturePlan[]): void {
  if (fieldCaptures.length !== 1) return;
  const prop = fieldCaptures[0].props[0];
  const cond = where[prop];
  if (cond === null || typeof cond !== 'object' || Array.isArray(cond)) return;
  if (Object.keys(cond).length !== 1) return;
  const isScalarPresence = (cond as { contains?: string }).contains === '';
  const some = (cond as { some?: object }).some;
  const isRelationPresence = some !== undefined && Object.keys(some).length === 0;
  if (isScalarPresence || isRelationPresence) delete where[prop];
}
