/**
 * semtree experiment 2026-12-15, round 2: the same 10 We probe patterns and
 * the flow-guard probes, said as a ModelQuery-shaped ASK tree (ask.ts).
 */
import { describe, test, expect } from 'vitest';
import { t, SD } from '@ad4m-spec/core';
import { ShapeCatalog } from '../src/shapes.js';
import { semtrexToQuery } from '../src/ask-semtrex.js';
import { askToModelQuery, resultToMatches, AQ as A, type AskOpts } from '../src/ask.js';

const TASK_DEF = t(SD.SHAPE, undefined,
  t(SD.NAME, 'Task'),
  t(SD.PROPERTY, undefined, t(SD.NAME, 'title'), t(SD.TYPE, 'string'), t(SD.REQUIRED)),
  t(SD.PROPERTY, undefined, t(SD.NAME, 'priority'), t(SD.TYPE, 'integer')),
  t(SD.RELATION, undefined, t(SD.NAME, 'assignee'), t(SD.SHAPE, 'Agent')),
  t(SD.RELATION, undefined, t(SD.NAME, 'tags'), t(SD.SHAPE, 'Tag'), t(SD.MANY)),
  t(SD.RELATION, undefined, t(SD.NAME, 'subtasks'), t(SD.SHAPE, 'Task'), t(SD.MANY)),
);
const AGENT_DEF = t(SD.SHAPE, undefined,
  t(SD.NAME, 'Agent'),
  t(SD.PROPERTY, undefined, t(SD.NAME, 'name'), t(SD.TYPE, 'string'), t(SD.REQUIRED)),
);
const catalog = new ShapeCatalog();
for (const d of [TASK_DEF, AGENT_DEF]) expect(catalog.addDef(d)).toBeUndefined();

const Q = (...kids: ReturnType<typeof t>[]) => t(A.QUERY, undefined, t(A.SHAPE, 'Task'), ...kids);
const W = (...kids: ReturnType<typeof t>[]) => t(A.WHERE, undefined, ...kids);
const F = (name: string, ...ops: ReturnType<typeof t>[]) => t(A.FIELD, name, ...ops);
const SEL = (...names: string[]) => t(A.SELECT, undefined, ...names.map(n => t(A.FIELD, n)));

type Probe = [name: string, ask: string, expect: 'OK' | 'REFUSED', opts?: AskOpts];
// the same 10 patterns as semx-probe.test.ts (round 1), said as annotated Semtrex
const probes: Probe[] = [
  ['1 eq baseline', '/TASK(TITLE="x")', 'OK'],
  ['2a count over relation, as a result', '/TASK(<n:#TAGS>)', 'OK'],
  ['2b count over relation, as a filter', '/TASK(#TAGS>2)', 'REFUSED'],
  ['2c order by a count', '/TASK{order:-n,limit:10}(<n:#TAGS>)', 'OK'],
  ['3 range inside capture', '/TASK(<p:PRIORITY>2>)', 'OK'],
  ['4 nested capture over relation', '/TASK(<t:TITLE>, ASSIGNEE/(<n:NAME>))', 'OK'],
  ['5 capture under OR', '/TASK(<t:TITLE>|<p:PRIORITY>)', 'OK'],
  ['6 transitive walk, no anchor', '/TASK(ASSIGNEE+)', 'REFUSED'],
  ['6a transitive walk from an anchor', '/TASK{order:-created,limit:50}(SUBTASKS+="task:root")', 'OK'],
  ['6b transitive count (whole branch)', '/TASK(<all:#SUBTASKS+>)', 'OK'],
  ['6c inbound, anchored: children of task:root', '/TASK(^SUBTASKS="task:root")', 'OK'],
  ['6d inbound, unanchored: agents some task points at', '/AGENT(^ASSIGNEE/(TITLE="x"))', 'REFUSED'],
  ['7 level on a field', '/TASK(ASSIGNEE{level:signed})', 'REFUSED'],
  ['7a level on the query (= executor default)', '/TASK{level:signed}(ASSIGNEE)', 'OK'],
  ['8 level on root', '/TASK{level:signed}', 'OK'],
  ['9 field provenance by time', '/TASK(TITLE{at<"2026-01-01"})', 'REFUSED'],
  ['9a root provenance by time', '/TASK{at<"2026-01-01T00:00:00Z"}', 'OK'],
  ['9b field provenance by author', '/TASK(TITLE{by:"did:x"})', 'OK'],
  ['10 two value tests in non-schema order', '/TASK(PRIORITY=1, TITLE="x")', 'OK'],
  ['P per-level meta: page + newest 3 subtasks', '/TASK{order:-created,limit:20,after:"",count}(<t:TITLE>, SUBTASKS?{order:-PRIORITY,limit:3}/(PRIORITY>=2, <p:PRIORITY>))', 'OK'],
  ['P include filters rows vs optional include', '/TASK(ASSIGNEE/(NAME="a"), SUBTASKS?/(<t:TITLE>))', 'OK'],
  ['P distinct', '/TASK{distinct}', 'REFUSED'],
  // flow guards (FINDINGS B1, B3, A7)
  ['G1 REQUIRES an assignee (guard, signed floor by default)', '/TASK(ASSIGNEE)', 'OK', { guard: true }],
  ['G2 guard lowers the floor', '/TASK{level:unverified}', 'REFUSED', { guard: true }],
  ['G3 FROM_ROLE at verified', '/AGENT{level:verified}', 'REFUSED', { guard: true }],
  ['G4 cross-instance guard: a subtask of $flow.base', '/TASK(^SUBTASKS="$flow.base")', 'OK', { guard: true }],
  ['G5 guard with a count: >= 2 subtasks', '/TASK(#SUBTASKS>=2)', 'REFUSED', { guard: true }],
  // an annotation on a walk edge cannot ride the hop (a walk reports endpoints):
  // it must refuse, not be dropped silently (spec 8.10.1)
  ['walk-step level annotation', '/TASK(SUBTASKS+{level:signed}="task:root")', 'REFUSED'],
  ['walk-step count-capture annotation', '/TASK(<all:#SUBTASKS+{level:signed}>)', 'REFUSED'],
  ['walk-step depth is kept (the one annot a walk carries)', '/TASK(SUBTASKS+{depth:2}="task:root")', 'OK'],
];

describe('ask probe: annotated Semtrex ASK -> QUERY IR -> ModelQueryInput', () => {
  for (const [name, semtrex, want, opts] of probes) {
    test(name, () => {
      const ir = semtrexToQuery(semtrex);
      const r = ir.ok ? askToModelQuery(catalog, ir.value, opts) : ir;
      const out = r.ok ? 'OK ' + JSON.stringify(r.value.query)
        : 'REFUSED ' + JSON.stringify(r.refusal.children?.map(c => c.value));
      console.log(`ASKPROBE | ${name} | ${semtrex} | ${out}`);
      expect(r.ok ? 'OK' : 'REFUSED').toBe(want);
    });
  }
  test('guard reads default to signed: no includeUnverified', () => {
    const r = askToModelQuery(catalog, Q(), { guard: true });
    expect(r.ok && r.value.query.includeUnverified).toBeFalsy();
  });
  test('result -> MATCHES with META', () => {
    const q = Q(t(A.ORDER, undefined, t(A.KEY, 'created'), t(A.DIRECTION, 'descending')), t(A.COUNT));
    const m = resultToMatches({ instances: [{ id: 'a', title: 'x', $tagCount: 2, assignee: { id: 'g', name: 'G' } }],
      totalCount: 7, nextCursor: 'c1' }, q);
    console.log('ASKPROBE | MATCHES |', JSON.stringify(m));
    expect(m.children?.[0].children?.[0]).toEqual({ symbol: 'TOTAL', value: 7 });
  });
});
