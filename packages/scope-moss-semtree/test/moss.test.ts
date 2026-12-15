/**
 * Moss-specific behaviour of scope-moss-semtree, and the round-2 ASK probes
 * (adapter-ad4m/test/ask-probe.test.ts) executed against the Moss pool.
 */
import { describe, test, expect } from 'vitest';
import { t, SD, S, type Tree } from '@ad4m-spec/core';
import { InProcessSemTreeHost, createMossSemtreeScope, type SemNodeJSON } from '../src/index.js';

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
  ['7a level on the query', '/TASK{level:signed}(ASSIGNEE)', 'OK', 1],
  ['8 level on root', '/TASK{level:signed}', 'OK', 4],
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
