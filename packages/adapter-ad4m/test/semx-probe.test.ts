/**
 * translator unit tests — SHAPE<->shape, pattern->ModelQuery,
 * EMIT->ops, rows->MATCHES. Pure layer; the scope-level behaviour is
 * covered by the conformance suite against the fake perspective.
 */

import { describe, test, expect } from 'vitest';
import { t, child, children, get, SD, S, symbolName } from '@ad4m-spec/core';
import { createBindingTable, installShapeSymbols, type SemTable } from '@ad4m-spec/ceptr-binding';
import {
  shapeDefToShapeJson, shapeJsonToShapeDef, ShapeCatalog, localName,
  decodeLiteral,
} from '../src/shapes.js';
import { patternToModelQuery, type TranslatedQuery } from '../src/query.js';
import { emitToOps } from '../src/emit.js';
import { rowsToMatches } from '../src/rows.js';

const AGENT = 'did:test:alice';
const NS = 'spec://';

const TASK_DEF = t(SD.SHAPE, undefined,
  t(SD.NAME, 'Task'),
  t(SD.PROPERTY, undefined, t(SD.NAME, 'title'), t(SD.TYPE, 'string'), t(SD.REQUIRED)),
  t(SD.PROPERTY, undefined, t(SD.NAME, 'priority'), t(SD.TYPE, 'integer')),
  t(SD.RELATION, undefined, t(SD.NAME, 'assignee'), t(SD.SHAPE, 'Agent')),
  t(SD.RELATION, undefined, t(SD.NAME, 'tags'), t(SD.SHAPE, 'Tag'), t(SD.MANY)),
);

const AGENT_DEF = t(SD.SHAPE, undefined,
  t(SD.NAME, 'Agent'),
  t(SD.PROPERTY, undefined, t(SD.NAME, 'name'), t(SD.TYPE, 'string'), t(SD.REQUIRED)),
);

function catalogWith(...defs: ReturnType<typeof t>[]): ShapeCatalog {
  const c = new ShapeCatalog();
  for (const d of defs) {
    const r = c.addDef(d);
    if (r !== undefined) throw new Error(`addDef failed: ${JSON.stringify(r)}`);
  }
  return c;
}

function semWith(...defs: ReturnType<typeof t>[]): SemTable {
  const sem = createBindingTable();
  for (const d of defs) installShapeSymbols(sem, d);
  return sem;
}

function query(sem: SemTable, catalog: ShapeCatalog, pattern: string, env?: ReturnType<typeof t>) {
  return patternToModelQuery(sem, catalog, pattern, env, { agent: AGENT });
}


// ---- semtree experiment 2026-12-15: what We / AD4M need vs what translates ----
const catalog = catalogWith(TASK_DEF, AGENT_DEF);
const sem = semWith(TASK_DEF, AGENT_DEF);
const probes: [string, string][] = [
  ['eq baseline', '/TASK(TITLE="x")'],
  ['count over relation (We aggregates.md)', '/TASK(#TAGS>2)'],
  ['range inside capture (We pushdown gap)', '/TASK(<p:PRIORITY>2>)'],
  ['nested capture over relation', '/TASK(<t:TITLE>, ASSIGNEE/(<n:NAME>))'],
  ['capture under OR', '/TASK(<t:TITLE>|<p:PRIORITY>)'],
  ['transitive walk (We traversal.md)', '/TASK(%ASSIGNEE)'],
  ['level on a field: REQUIRES only signed data', '/TASK(ASSIGNEE{level>=signed})'],
  ['level on root', '/TASK{level>=signed}'],
  ['field provenance by author time', '/TASK(TITLE{at<"2026-01-01"})'],
  ['two value tests in non-schema order', '/TASK(PRIORITY=1, TITLE="x")'],
];
describe('semx probe: pattern -> ModelQuery', () => {
  for (const [name, p] of probes) {
    test(name, () => {
      const r = query(sem, catalog, p);
      const out = r.ok ? 'OK ' + JSON.stringify(r.value.query) : 'REFUSED ' + JSON.stringify(r.refusal);
      console.log(`PROBE | ${name} | ${p} | ${out}`);
    });
  }
});
