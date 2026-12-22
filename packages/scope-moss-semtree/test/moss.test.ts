/**
 * Moss-specific behaviour of scope-moss-semtree, and the round-2 ASK probes
 * (adapter-ad4m/test/ask-probe.test.ts) executed against the Moss pool.
 */
import { describe, test, expect, beforeAll } from 'vitest';
import { t, SD, S, type Tree, get, children } from '@ad4m-spec/core';
import { InProcessSemTreeHost, createMossSemtreeScope, type SemNodeJSON } from '../src/index.js';
import { evalModelQuery, type EvalCtx } from '../src/mq-eval.js';

const sid = (id: number) => ({ context: 1, semtype: 2, id } as any);
/** A tool that builds trees like Eric's example: ids from its OWN fresh table. */
function postTree(order: string[], title: string, content: string): SemNodeJSON {
  const idOf = (l: string) => order.indexOf(l) + 1;
  return { symbol: sid(idOf('POST')), label: 'POST', children: [
    { symbol: sid(idOf('TITLE')), label: 'TITLE', surface: title },
    { symbol: sid(idOf('CONTENT')), label: 'CONTENT', surface: content },
  ] };
}
const POST_DEFS = { symbols: [
  { label: 'POST', structureLabel: 'TREE' }, { label: 'TITLE', structureLabel: 'CSTRING' }, { label: 'CONTENT', structureLabel: 'CSTRING' },
], structures: [] };
const POST_SHAPE = t(SD.SHAPE, undefined, t(SD.NAME, 'Post'),
  t(SD.PROPERTY, undefined, t(SD.NAME, 'title'), t(SD.TYPE, 'string'), t(SD.REQUIRED)),
  t(SD.PROPERTY, undefined, t(SD.NAME, 'content'), t(SD.TYPE, 'string')));

describe('Moss bus specifics', () => {
  test('a spec ASK reaches trees published by another Moss tool', async () => {
    const host = new InProcessSemTreeHost({ matchBy: 'label' });
    const posts = host.services('posts-tool');
    await posts.registerDefinitions(POST_DEFS);
    await posts.publishTree(postTree(['POST', 'TITLE', 'CONTENT'], 'Hello', 'from the posts tool'));
    await posts.publishTree(postTree(['POST', 'TITLE', 'CONTENT'], 'Second', 'more'));
    const scope = createMossSemtreeScope({ services: host.services('spec-tool'), appletId: 'spec-tool', agent: 'did:test:alice' });
    expect((await scope.send(t(S.EMIT, undefined, t(S.CREATE, undefined, POST_SHAPE)))).symbol).toBe('RECEIPT');
    const m = scope.askSemtrex('/POST{order:TITLE}(<t:TITLE>)');
    console.log('MOSS | foreign | ', JSON.stringify(m));
    const recs = (m.children ?? []).filter(c => c.symbol === 'RECORD');
    expect(recs.map(r => r.children?.find(c => c.symbol === 'FIELD')?.children?.[0].value)).toEqual(['Hello', 'Second']);
    // provenance is synthetic: Moss trees carry no author
    expect([...scope.pool.values()][0].author).toBe('moss:applet:posts-tool');
  });

  test('M1: faithful id matching breaks when two tools number symbols differently', async () => {
    const host = new InProcessSemTreeHost({ matchBy: 'id' });
    const a = host.services('tool-a'), b = host.services('tool-b');
    await a.registerDefinitions(POST_DEFS);
    const got: string[] = [];
    a.onSemTreeData(e => got.push(String(e.tree.children?.[0].surface)));
    await a.subscribeByPattern('/POST/(TITLE,CONTENT)');
    // tool B defined CONTENT before TITLE in its own table (or has other symbols first)
    await b.publishTree(postTree(['POST', 'CONTENT', 'TITLE'], 'from B', 'body'));
    await b.publishTree(postTree(['POST', 'TITLE', 'CONTENT'], 'from B, same order', 'body'));
    console.log('MOSS | M1 id-mode delivered:', got);
    expect(got).toEqual(['from B, same order']);
  });

  test('restart: a new scope rebuilds from the bus replay; the ring buffer is the only persistence', async () => {
    const host = new InProcessSemTreeHost({ matchBy: 'label', bufferSize: 3 });
    const mk = () => createMossSemtreeScope({ services: host.services('spec-tool'), appletId: 'spec-tool', agent: 'did:test:alice' });
    const s1 = mk();
    await s1.send(t(S.EMIT, undefined, t(S.CREATE, undefined, POST_SHAPE)));
    for (const n of ['a', 'b', 'c', 'd']) await s1.send(t(S.EMIT, undefined, t(S.CREATE, undefined, t(SD.SHAPE, 'Post'), t('TITLE', n))));
    const s2 = mk(); // e.g. the iframe reloaded
    await s2.send(t(S.EMIT, undefined, t(S.CREATE, undefined, POST_SHAPE)));
    console.log('MOSS | replay after restart:', [...s2.pool.keys()]);
    expect(s2.pool.size).toBe(3); // 'a' fell out of the 3-tree ring
  });
});

// ---------------- the round-2 probes, executed ----------------
const TASK_DEF = t(SD.SHAPE, undefined, t(SD.NAME, 'Task'),
  t(SD.PROPERTY, undefined, t(SD.NAME, 'title'), t(SD.TYPE, 'string'), t(SD.REQUIRED)),
  t(SD.PROPERTY, undefined, t(SD.NAME, 'priority'), t(SD.TYPE, 'integer')),
  t(SD.RELATION, undefined, t(SD.NAME, 'assignee'), t(SD.SHAPE, 'Agent')),
  t(SD.RELATION, undefined, t(SD.NAME, 'tags'), t(SD.SHAPE, 'Tag'), t(SD.MANY)),
  t(SD.RELATION, undefined, t(SD.NAME, 'subtasks'), t(SD.SHAPE, 'Task'), t(SD.MANY)));
const AGENT_DEF = t(SD.SHAPE, undefined, t(SD.NAME, 'Agent'),
  t(SD.PROPERTY, undefined, t(SD.NAME, 'name'), t(SD.TYPE, 'string'), t(SD.REQUIRED)));
const TAG_DEF = t(SD.SHAPE, undefined, t(SD.NAME, 'Tag'),
  t(SD.PROPERTY, undefined, t(SD.NAME, 'label'), t(SD.TYPE, 'string'), t(SD.REQUIRED)));

type Probe = [name: string, ask: string, want: 'OK' | 'REFUSED', rows?: number];
const probes: Probe[] = [
  ['1 eq baseline', '/TASK(TITLE="x")', 'OK', 1],
  ['2a count over relation, as a result', '/TASK(<n:#TAGS>)', 'OK', 4],
  ['2b count over relation, as a filter', '/TASK(#TAGS>2)', 'REFUSED'],
  ['2c order by a count', '/TASK{order:-n,limit:10}(<n:#TAGS>)', 'OK', 4],
  ['3 range inside capture', '/TASK(<p:PRIORITY>2>)', 'OK', 1],
  ['4 nested capture over relation', '/TASK(<t:TITLE>, ASSIGNEE/(<n:NAME>))', 'OK', 1],
  ['5 capture under OR', '/TASK(<t:TITLE>|<p:PRIORITY>)', 'OK', 4],
  ['6 transitive walk, no anchor', '/TASK(ASSIGNEE+)', 'REFUSED'],
  ['6a transitive walk from an anchor', '/TASK{order:-created,limit:50}(SUBTASKS+="task:root")', 'OK', 0],
  ['6b transitive count (whole branch)', '/TASK(<all:#SUBTASKS+>)', 'OK', 4],
  ['6c inbound, anchored: children of task:root', '/TASK(^SUBTASKS="task:root")', 'OK', 2],
  ['6d inbound, unanchored', '/AGENT(^ASSIGNEE/(TITLE="x"))', 'REFUSED'],
  ['7 level on a field', '/TASK(ASSIGNEE{level:signed})', 'REFUSED'],
  // 7a/8: on AD4M `level:signed` is the executor's default (the probes are OK there).
  // Here it must REFUSE: DESCRIBE claims `LEVELS ( UNSIGNED )`, so a signed read is a
  // capability the scope does not have — spec 8.10.1 ("the scope MUST run the whole
  // ASK or answer with a REFUSAL") + 8.13 (`not-supported`). Returning the unsigned
  // rows would answer a signed ask with data that cannot satisfy it.
  ['7a level on the query', '/TASK{level:signed}(ASSIGNEE)', 'REFUSED'],
  ['8 level on root', '/TASK{level:signed}', 'REFUSED'],
  ['9 field provenance by time', '/TASK(TITLE{at<"2026-01-01"})', 'REFUSED'],
  ['9a root provenance by time', '/TASK{at<"2026-01-01T00:00:00Z"}', 'OK', 0],
  ['9b field provenance by author', '/TASK(TITLE{by:"did:test:alice"})', 'OK', 4],
  ['10 two value tests, non-schema order', '/TASK(PRIORITY=1, TITLE="x")', 'OK', 1],
  ['P page + newest 3 subtasks', '/TASK{order:-created,limit:20,after:"",count}(<t:TITLE>, SUBTASKS?{order:-PRIORITY,limit:3}/(PRIORITY>=2, <p:PRIORITY>))', 'OK', 4],
  ['P include filters rows vs optional include', '/TASK(ASSIGNEE/(NAME="a"), SUBTASKS?/(<t:TITLE>))', 'OK', 1],
  ['P distinct', '/TASK{distinct}', 'REFUSED'],
];

describe('round-2 ASK probes against the Moss pool (executed, not just translated)', async () => {
  const host = new InProcessSemTreeHost({ matchBy: 'label' });
  const scope = createMossSemtreeScope({ services: host.services('spec-tool'), appletId: 'spec-tool', agent: 'did:test:alice' });
  const emit = async (...ops: Tree[]) => { const r = await scope.send(t(S.EMIT, undefined, ...ops)); expect(r.symbol, JSON.stringify(r)).toBe('RECEIPT'); };
  const C = (shape: string, id: string, ...kids: Tree[]) => t(S.CREATE, undefined, t(SD.SHAPE, shape), t(S.ID, id), ...kids);
  await emit(t(S.CREATE, undefined, AGENT_DEF), t(S.CREATE, undefined, TAG_DEF), t(S.CREATE, undefined, TASK_DEF));
  await emit(C('Agent', 'agent:a', t('NAME', 'a')), ...['t1', 't2', 't3'].map(x => C('Tag', `tag:${x}`, t('LABEL', x))));
  await emit(C('Task', 'task:s3', t('TITLE', 's3')));
  await emit(C('Task', 'task:s1', t('TITLE', 's1'), t('PRIORITY', 3), t('SUBTASKS', 'task:s3')));
  await emit(C('Task', 'task:s2', t('TITLE', 's2'), t('PRIORITY', 2)));
  await emit(C('Task', 'task:root', t('TITLE', 'x'), t('PRIORITY', 1), t('ASSIGNEE', 'agent:a'),
    t('TAGS', 'tag:t1'), t('TAGS', 'tag:t2'), t('TAGS', 'tag:t3'), t('SUBTASKS', 'task:s1'), t('SUBTASKS', 'task:s2')));

  for (const [name, semtrex, want, rows] of probes) {
    test(name, () => {
      const m = scope.askSemtrex(semtrex);
      const n = (m.children ?? []).filter(c => c.symbol === 'RECORD').length;
      const got = m.symbol === 'REFUSAL' ? 'REFUSED' : 'OK';
      console.log(`MOSSPROBE | ${name} | ${semtrex} | ${got} | rows=${n} | ${JSON.stringify(m).slice(0, 400)}`);
      expect(got).toBe(want);
      if (rows !== undefined) expect(n).toBe(rows);
    });
  }
});

// ---------------- level enforcement (Job 1) ----------------
// DESCRIBE claims `LEVELS ( UNSIGNED )`: every record on the bus is unsigned.
// A level the scope does not offer is a capability it lacks, so an ASK at that
// level is REFUSED `not-supported` (spec 8.10.1: "the scope MUST run the whole
// ASK or answer with a REFUSAL. It MUST NOT drop a part silently"; 8.10a.4:
// "What a scope cannot run is a REFUSAL naming the node"; 8.13: `not-supported`
// = "this scope does not run that"). `level:unverified` is servable: every row
// qualifies. `level:unsigned`/`hosted` are refused `invalid` by the shared
// compiler's vocabulary — as before.

const POLL_DEF = t(SD.SHAPE, undefined, t(SD.NAME, 'Poll'),
  t(SD.PROPERTY, undefined, t(SD.NAME, 'question'), t(SD.TYPE, 'string'), t(SD.REQUIRED)),
  t(SD.PROPERTY, undefined, t(SD.NAME, 'status'), t(SD.TYPE, 'string')));
const OP_SIGNED_GUARD = t('OPERATION', undefined, t(SD.NAME, 'sign-me'), t('ON', 'Poll'),
  t(SD.REQUIRES, '/POLL{level:signed}(STATUS="open")'), t('BY', 'anyone'),
  t(SD.ACTION, undefined, t(S.UPDATE, undefined, t(S.SET, undefined, t('STATUS', 'closed')))));
const OP_UNVERIFIED_GUARD = t('OPERATION', undefined, t(SD.NAME, 'lower-floor'), t('ON', 'Poll'),
  t(SD.REQUIRES, '/POLL{level:unverified}(STATUS="open")'), t('BY', 'anyone'),
  t(SD.ACTION, undefined, t(S.UPDATE, undefined, t(S.SET, undefined, t('STATUS', 'closed')))));
const OP_PLAIN_GUARD = t('OPERATION', undefined, t(SD.NAME, 'plain'), t('ON', 'Poll'),
  t(SD.REQUIRES, '/POLL(STATUS="open")'), t('BY', 'anyone'),
  t(SD.ACTION, undefined, t(S.UPDATE, undefined, t(S.SET, undefined, t('STATUS', 'closed')))));

describe('level enforcement — every record on the bus is unsigned', () => {
  const host = new InProcessSemTreeHost({ matchBy: 'label' });
  const scope = createMossSemtreeScope({ services: host.services('spec-tool'), appletId: 'spec-tool', agent: 'did:test:alice', topic: 'scope:test' });
  const emit = async (...ops: Tree[]) => {
    const r = await scope.send(t(S.EMIT, undefined, ...ops));
    expect(r.symbol, JSON.stringify(r)).toBe('RECEIPT');
    return r;
  };
  const kw = (m: Tree) => `${get(m, S.KIND)} ${get(m, S.WHAT)}`;
  const recIds = (m: Tree) => children(m, 'RECORD').map(r => String(get(r, 'ID'))).sort();

  // one Poll + one Task; two of the operations demand a level the scope lacks
  beforeAll(async () => {
    await emit(t(S.CREATE, undefined, POLL_DEF), t(S.CREATE, undefined, TASK_DEF));
    await emit(t(S.CREATE, undefined, t(SD.SHAPE, 'Poll'), t(S.ID, 'poll:1'), t('QUESTION', 'Q'), t('STATUS', 'open')));
    await emit(t(S.CREATE, undefined, t(SD.SHAPE, 'Task'), t(S.ID, 'task:x'), t('TITLE', 'x')));
    await emit(t(S.CREATE, undefined, OP_SIGNED_GUARD));
    await emit(t(S.CREATE, undefined, OP_UNVERIFIED_GUARD));
    await emit(t(S.CREATE, undefined, OP_PLAIN_GUARD));
  });

  test('annotated ASK {level:signed} refuses not-supported', () => {
    const m = scope.askSemtrex('/TASK{level:signed}');
    expect(kw(m)).toBe('not-supported QUERY/LEVEL');
  });
  test('annotated ASK {level:verified} refuses (compiler)', () => {
    expect(kw(scope.askSemtrex('/TASK{level:verified}'))).toBe('not-supported QUERY/LEVEL');
  });
  test('{level:unverified} answers: every row qualifies (the pool is unsigned)', () => {
    expect(recIds(scope.askSemtrex('/TASK{level:unverified}'))).toEqual(['task:x']);
  });
  test('{level:unsigned} is still refused invalid — the compiler vocabulary, as before', () => {
    expect(kw(scope.askSemtrex('/TASK{level:unsigned}'))).toBe('invalid QUERY/LEVEL');
  });
  test('no level: unchanged', () => {
    expect(recIds(scope.askSemtrex('/TASK'))).toEqual(['task:x']);
  });
  test('a level annotation on a walk step cannot ride the hop', () => {
    expect(kw(scope.askSemtrex('/TASK(SUBTASKS+{level:signed}="task:x")'))).toBe('not-supported PATTERN/SUBTASKS/{level}');
    expect(kw(scope.askSemtrex('/TASK(<all:#SUBTASKS+{level:signed}>)'))).toBe('not-supported PATTERN/SUBTASKS/{level}');
  });

  test('vector ASK(PATTERN "/TASK{level:signed}") refuses the same way', async () => {
    const m = await scope.send(t(S.ASK, undefined, t(S.PATTERN, '/TASK{level:signed}')));
    expect(kw(m)).toBe('not-supported QUERY/LEVEL');
  });
  test('LIVE signed ask refuses — no handle, no later pushes', async () => {
    const m = await scope.send(t(S.ASK, undefined, t(S.PATTERN, '/TASK{level:signed}'), t(S.LIVE)));
    expect(kw(m)).toBe('not-supported QUERY/LEVEL');
    expect(get(m, S.HANDLE)).toBeUndefined();
  });
  test('a LEVEL child on ASK is not dropped silently', async () => {
    const m = await scope.send(t(S.ASK, undefined, t(S.PATTERN, '/TASK'), t('LEVEL', 'signed')));
    expect(kw(m)).toBe('not-supported ASK/LEVEL');
  });
  test('a SCOPE child naming another scope is not dropped silently', async () => {
    const m = await scope.send(t(S.ASK, undefined, t(S.PATTERN, '/TASK'), t(S.SCOPE, 'moss:other')));
    expect(kw(m)).toBe('invalid SCOPE');
  });
  test('PATTERN and SEMTREX together are refused, not one-read-one-dropped', async () => {
    const m = await scope.send(t(S.ASK, undefined, t(S.PATTERN, '/TASK'), t('SEMTREX', '/TASK')));
    expect(get(m, S.KIND)).toBe('invalid');
  });
  test('ENVELOPE on a SEMTREX ask is refused (meta lives in the annotations)', async () => {
    const m = await scope.send(t(S.ASK, undefined, t('SEMTREX', '/TASK'), t(S.ENVELOPE, undefined, t(S.COUNT))));
    expect(kw(m)).toBe('not-supported ASK/ENVELOPE');
  });

  test('CAN with a LEVEL child refuses', async () => {
    const m = await scope.send(t(S.ASK, undefined, t('CAN', undefined, t(S.INSTANCE, 'poll:1'), t('LEVEL', 'signed'))));
    expect(kw(m)).toBe('not-supported CAN/LEVEL');
  });
  test('CAN: a guard that asks level signed makes the op DENIED, never allowed', async () => {
    const a = await scope.send(t(S.ASK, undefined, t('CAN', undefined, t(S.INSTANCE, 'poll:1'))));
    const denied = children(a, 'DENIED').map(x => `${get(x, SD.NAME)}: ${get(x, 'WHY')}`);
    expect(children(a, 'ALLOWED').map(x => get(x, SD.NAME))).toEqual(['plain']);
    expect(denied).toContain('sign-me: guard-invalid: level signed (the bus carries unsigned records only)');
    expect(denied).toContain('lower-floor: guard-invalid: QUERY/LEVEL');
  });
  test('INVOKE refuses the signed-guard op instead of running it', async () => {
    const m = await scope.send(t(S.EMIT, undefined,
      t('INVOKE', undefined, t(SD.NAME, 'sign-me'), t(S.INSTANCE, 'poll:1'))));
    expect(get(m, S.KIND)).toBe('not-allowed');
    expect(String(get(m, S.MESSAGE))).toContain('level signed');
    // and it was not applied:
    expect(scope.pool.get('poll:1')!.fields.get('status')!.values).toEqual(['open']);
  });
  test('INVOKE refuses the floor-lowering op too', async () => {
    const m = await scope.send(t(S.EMIT, undefined,
      t('INVOKE', undefined, t(SD.NAME, 'lower-floor'), t(S.INSTANCE, 'poll:1'))));
    expect(get(m, S.KIND)).toBe('not-allowed');
  });
  test('an INVOKE child the form does not carry is refused, not dropped', async () => {
    const m = await scope.send(t(S.EMIT, undefined,
      t('INVOKE', undefined, t(SD.NAME, 'plain'), t(S.INSTANCE, 'poll:1'), t('LEVEL', 'signed'))));
    expect(get(m, S.KIND)).toBe('invalid');
  });
  test('an OPERATION with a stray child is refused at declare', async () => {
    const op = t('OPERATION', undefined, t(SD.NAME, 'odd'), t('ON', 'Poll'), t('LEVEL', 'signed'),
      t(SD.ACTION, undefined, t(S.UPDATE, undefined, t(S.SET, undefined, t('STATUS', 'x')))));
    const m = await scope.send(t(S.EMIT, undefined, t(S.CREATE, undefined, op)));
    expect(get(m, S.KIND)).toBe('invalid');
  });
});

// ---------------- walk direction (Job 2, the "Open question", probe 6a) ----------------
// Executor `Scope::Traverse` (rust-executor model_query/types.rs, ScopeDirection):
//   out: `anchor --predicate--> result` — the anchor owns the link.
//   in : `result --predicate--> anchor` — the result owns the link, pointing back.
// sparql_builder.rs: `Out` emits `?anchor <pred>+ ?source`, `In` emits
// `?source <pred>+ ?anchor`; a walk (transitive) excludes its anchors.
// Surface (ask-semtrex.ts): `REL+="a"` -> direction in (row reaches a);
// `^REL="a"` / `^REL+="a"` -> direction out (a reaches the row). Spec 8.10a:
// "`REL+="id"` rows that reach `id` over REL in one or more hops".
// The seeded chain a→b→c→d makes direct and transitive answers differ.

describe('walk direction: the four SUBTASKS forms vs the executor', () => {
  const host = new InProcessSemTreeHost({ matchBy: 'label' });
  const scope = createMossSemtreeScope({ services: host.services('spec-tool'), appletId: 'spec-tool', agent: 'did:test:alice' });
  const C = (id: string, ...kids: Tree[]) => t(S.CREATE, undefined, t(SD.SHAPE, 'Task'), t(S.ID, id), ...kids);
  const ids = (m: Tree) => children(m, 'RECORD').map(r => String(get(r, 'ID'))).sort();
  beforeAll(async () => {
    const r = await scope.send(t(S.EMIT, undefined, t(S.CREATE, undefined, TASK_DEF)));
    expect(r.symbol, JSON.stringify(r)).toBe('RECEIPT');
    for (const op of [
      C('task:a', t('TITLE', 'a'), t('SUBTASKS', 'task:b')),
      C('task:b', t('TITLE', 'b'), t('SUBTASKS', 'task:c')),
      C('task:c', t('TITLE', 'c'), t('SUBTASKS', 'task:d')),
      C('task:d', t('TITLE', 'd')),
      C('task:x', t('TITLE', 'x'), t('SUBTASKS', 'task:y')),
      C('task:y', t('TITLE', 'y'), t('SUBTASKS', 'task:x')),
    ]) {
      const r2 = await scope.send(t(S.EMIT, undefined, op));
      expect(r2.symbol, JSON.stringify(r2)).toBe('RECEIPT');
    }
  });

  test('SUBTASKS="x" — the row owns the link: direct parents of x', () => {
    expect(ids(scope.askSemtrex('/TASK(SUBTASKS="task:c")'))).toEqual(['task:b']);
    expect(ids(scope.askSemtrex('/TASK(SUBTASKS="task:d")'))).toEqual(['task:c']);
  });
  test('SUBTASKS+="x" — direction in, transitive: the rows that REACH x', () => {
    expect(ids(scope.askSemtrex('/TASK(SUBTASKS+="task:c")'))).toEqual(['task:a', 'task:b']);
    expect(ids(scope.askSemtrex('/TASK(SUBTASKS+="task:d")'))).toEqual(['task:a', 'task:b', 'task:c']);
  });
  test('^SUBTASKS="x" — direction out, one hop: direct children of x', () => {
    expect(ids(scope.askSemtrex('/TASK(^SUBTASKS="task:a")'))).toEqual(['task:b']);
    expect(ids(scope.askSemtrex('/TASK(^SUBTASKS="task:c")'))).toEqual(['task:d']);
  });
  test('^SUBTASKS+="x" — direction out, transitive: all descendants of x', () => {
    expect(ids(scope.askSemtrex('/TASK(^SUBTASKS+="task:a")'))).toEqual(['task:b', 'task:c', 'task:d']);
    expect(ids(scope.askSemtrex('/TASK(^SUBTASKS+="task:c")'))).toEqual(['task:d']);
  });
  test('probe 6a settled: SUBTASKS+="task:a" answers the ANCESTORS of a — none', () => {
    // "rows that reach a" per the executor's direction:in. For "descendants of a"
    // the surface is ^SUBTASKS+="task:a" (direction out), as spec 8.10a reads it.
    expect(ids(scope.askSemtrex('/TASK(SUBTASKS+="task:a")'))).toEqual([]);
  });
});

// mq-eval edge semantics, checked against the executor source directly
describe('mq-eval Traverse details (executor parity)', () => {
  const mk = (id: string, subtasks: string[] = []) =>
    ({ id, shape: 'TASK', author: 'a', created: '2026-01-01T00:00:00Z', version: 1,
       fields: new Map(subtasks.length ? [['subtasks', { values: subtasks, author: 'a', time: '2026-01-01T00:00:00Z' }]] : []),
       source: 'spec-tool' });
  const ctx: EvalCtx = {
    pool: new Map([['task:a', mk('task:a', ['task:b'])], ['task:b', mk('task:b', ['task:c'])],
                   ['task:c', mk('task:c', ['task:d'])], ['task:d', mk('task:d')],
                   ['task:x', mk('task:x', ['task:y'])], ['task:y', mk('task:y', ['task:x'])],
                   ['task:z', mk('task:z', ['task:z'])]]),
    isRelation: (_s, f) => f === 'subtasks',
    fieldOfPredicate: iri => iri.replace(/^.*[/#]/, ''),
  };
  const q = (parent: Record<string, unknown>) =>
    evalModelQuery(ctx, ['TASK'], { parent }).instances.map(i => i.id).sort();

  test('a walk excludes its anchors, even in a cycle (executor: not_in_filter on transitive)', () => {
    expect(q({ ids: ['task:x'], predicate: 'spec://subtasks', direction: 'out', transitive: true })).toEqual(['task:y']);
    expect(q({ ids: ['task:x'], predicate: 'spec://subtasks', direction: 'in', transitive: true })).toEqual(['task:y']);
  });
  test('a walk from two anchors returns neither, also when one reaches the other', () => {
    expect(q({ ids: ['task:a', 'task:b'], predicate: 'spec://subtasks', direction: 'out', transitive: true })).toEqual(['task:c', 'task:d']);
    expect(q({ ids: ['task:c', 'task:d'], predicate: 'spec://subtasks', direction: 'in', transitive: true })).toEqual(['task:a', 'task:b']);
  });
  test('a single step keeps a self-child (the executor excludes only on walks)', () => {
    for (const direction of ['out', 'in']) {
      expect(q({ ids: ['task:z'], predicate: 'spec://subtasks', direction })).toEqual(['task:z']);
      expect(q({ ids: ['task:z'], predicate: 'spec://subtasks', direction, transitive: true })).toEqual([]);
    }
  });
  test('maxDepth bounds a transitive walk (1 = direct neighbours)', () => {
    expect(q({ ids: ['task:d'], predicate: 'spec://subtasks', direction: 'in', transitive: true, maxDepth: 1 })).toEqual(['task:c']);
    expect(q({ ids: ['task:d'], predicate: 'spec://subtasks', direction: 'in', transitive: true, maxDepth: 2 })).toEqual(['task:b', 'task:c']);
  });
  test('a missing direction defaults to out (ScopeDirection::Out is #[default])', () => {
    expect(q({ ids: ['task:a'], predicate: 'spec://subtasks' })).toEqual(['task:b']);
    expect(q({ ids: ['task:a'], predicate: 'spec://subtasks', transitive: true })).toEqual(['task:b', 'task:c', 'task:d']);
  });
  test('levels / limitPerAnchor / maxDepth-without-transitive are unhandled, so they throw (no silent drop)', () => {
    expect(() => q({ ids: ['task:a'], predicate: 'spec://subtasks', levels: [2, 1] })).toThrow();
    expect(() => q({ ids: ['task:a'], predicate: 'spec://subtasks', limitPerAnchor: 2 })).toThrow();
    expect(() => q({ ids: ['task:a'], predicate: 'spec://subtasks', maxDepth: 1 })).toThrow();
  });
});
