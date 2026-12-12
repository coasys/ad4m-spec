/**
 * rows.ts — `modelQuery` instances → MATCH children of MATCHES.
 *
 *   MATCH ( INSTANCE <instance id>, SHAPE <local class name>, <captures…> )
 *
 * A fields-capture child is one node per LINK row of the captured
 * property — `__links.<prop>` is asked for in the query (`links`), so the
 * child carries the link's author + time as provenance (and its proof
 * when present). When the perspective returns no `__links`, values fall
 * back to the hydrated fields without provenance (GAPS.md).
 *
 * An `author` capture (`/TASK{by:<w>}`) is `w` with the instance's author
 * as value — the instance rule: author of the instance = earliest link's
 * author, which is what the executor exposes as `instance.author`.
 */

import { type Tree, type TreeValue, t, matchNode } from '@ad4m-spec/core';
import type { CapturePlan } from './query.js';
import { decodeLiteral, localName } from './shapes.js';

interface LinkRow {
  author?: string;
  timestamp?: string;
  data?: { source?: string; predicate?: string | null; target?: string };
  proof?: { key?: string; signature?: string; valid?: boolean; invalid?: boolean };
  status?: string | null;
}

export function rowsToMatches(
  instances: any[],
  captures: CapturePlan[],
  defaultShape: string,
  specName?: (classish: string) => string,
): Tree[] {
  const nameOf = specName ?? localName;
  return instances.map(inst => matchNode(
    inst.id ?? inst.baseExpression,
    inst.__subjectClass !== undefined ? nameOf(inst.__subjectClass) : defaultShape,
    captures.map(c => captureNode(inst, c)),
    // The create's provenance on the INSTANCE child — the executor's
    // "instance author/time" is its earliest link's (see the author rule).
    inst.author !== undefined
      ? { author: inst.author, time: inst.createdAt ?? inst.timestamp ?? '' }
      : undefined,
  ));
}

function captureNode(inst: any, plan: CapturePlan): Tree {
  if (plan.kind === 'author') return t(plan.name, inst.author);
  const kids: Tree[] = [];
  const times: string[] = [];
  for (let i = 0; i < plan.props.length; i++) {
    const prop = plan.props[i];
    const sym = plan.symbols[i];
    const rows: LinkRow[] | undefined = inst.__links?.[prop];
    if (rows !== undefined) {
      for (const row of rows) {
        if (plan.authorFilter !== undefined && row.author !== plan.authorFilter) continue;
        const value = decodeLiteral(row.data?.target ?? '');
        if (plan.valuesFilter !== undefined) {
          const inSet = plan.valuesFilter.values.some(v => v === value);
          if (plan.valuesFilter.negated ? inSet : !inSet) continue;
        }
        kids.push(fieldNode(sym, value, row));
        times.push(row.timestamp ?? '');
      }
    } else {
      // no __links: fall back to hydrated values, no provenance (GAPS.md)
      for (const v of hydratedValues(inst[prop])) {
        if (plan.valuesFilter !== undefined) {
          const inSet = plan.valuesFilter.values.some(x => x === v);
          if (plan.valuesFilter.negated ? inSet : !inSet) continue;
        }
        kids.push(t(sym, v as TreeValue));
        times.push('');
      }
    }
  }
  // FOR clip: order the capture's rows by link timestamp (created /
  // updated both map to it — a link carries one time), then offset/limit.
  const clip = plan.clip;
  if (clip !== undefined) {
    let idx = kids.map((_, i) => i);
    if (clip.orderKey !== undefined) {
      const dir = clip.descending ? -1 : 1;
      idx = idx.sort((a, b) => {
        const ta = times[a], tb = times[b];
        return (ta === tb ? a - b : ta < tb ? -1 : 1) * dir;
      });
    }
    if (clip.offset) idx = idx.slice(clip.offset);
    if (clip.limit !== undefined) idx = idx.slice(0, clip.limit);
    return t(plan.name, undefined, ...idx.map(i => kids[i]));
  }
  return t(plan.name, undefined, ...kids);
}

function hydratedValues(v: unknown): unknown[] {
  if (v === undefined) return [];
  return Array.isArray(v) ? v : [v];
}

function fieldNode(symbol: string, value: unknown, row: LinkRow): Tree {
  const node = t(symbol, value as TreeValue);
  if (row.author !== undefined || row.timestamp !== undefined) {
    node.provenance = {
      author: row.author ?? '',
      time: row.timestamp ?? '',
      ...(row.proof?.signature ? { proof: { key: row.proof.key ?? '', signature: row.proof.signature } } : {}),
    };
  }
  return node;
}
