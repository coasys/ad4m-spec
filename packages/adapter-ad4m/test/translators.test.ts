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

// ---- shapeDefToShapeJson / shapeJsonToShapeDef ----

describe('shapeDefToShapeJson', () => {
  const shape = shapeDefToShapeJson(TASK_DEF, NS);

  test('target class + namespace', () => {
    expect(shape.target_class).toBe('spec://Task');
    expect(shape.node_shape_uri).toBe('spec://TaskShape');
  });

  test('scalar property: datatype, setter, required', () => {
    const title = shape.properties.find(p => p.name === 'title')!;
    expect(title.path).toBe('spec://title');
    expect(title.node_kind).toBe('Literal');
    expect(title.datatype).toBe('xsd://string');
    expect(title.min_count).toBe(1);
    expect(title.max_count).toBe(1);
    expect(title.setter?.[0].action).toBe('setSingleTarget');
    const prio = shape.properties.find(p => p.name === 'priority')!;
    expect(prio.min_count).toBeUndefined();
    expect(prio.datatype).toBe('xsd://integer');
  });

  test('relations: hasOne setter, hasMany adder/remover + collection', () => {
    const a = shape.properties.find(p => p.name === 'assignee')!;
    expect(a.node_kind).toBe('IRI');
    expect(a.relation_kind).toBe('hasOne');
    expect(a.target_class_name).toBe('Agent');
    expect(a.setter?.[0].action).toBe('setSingleTarget');
    const tags = shape.properties.find(p => p.name === 'tags')!;
    expect(tags.relation_kind).toBe('hasMany');
    expect(tags.collection).toBe(true);
    expect(tags.adder?.[0].action).toBe('addLink');
    expect(tags.remover?.[0].action).toBe('removeLink');
  });

  test('shapeJsonToShapeDef round-trips what spec can say', () => {
    const back = shapeJsonToShapeDef(shape);
    expect(get(back, SD.NAME)).toBe('Task');
    const props = children(back, SD.PROPERTY).map(p => get(p, SD.NAME));
    const rels = children(back, SD.RELATION).map(r => get(r, SD.NAME));
    expect(props).toEqual(['title', 'priority']);
    expect(rels).toEqual(['assignee', 'tags']);
    const title = children(back, SD.PROPERTY)[0];
    expect(child(title, SD.REQUIRED)).toBeDefined();
    const tags = children(back, SD.RELATION)[1];
    expect(child(tags, SD.MANY)).toBeDefined();
  });
});

describe('decodeLiteral', () => {
  test('literal prefixes decode; uris pass through', () => {
    expect(decodeLiteral('literal:string:Write%20spec')).toBe('Write spec');
    expect(decodeLiteral('literal:number:3')).toBe(3);
    expect(decodeLiteral('literal:boolean:true')).toBe(true);
    expect(decodeLiteral('literal:json:null')).toBe(null);
    expect(decodeLiteral('mem://42')).toBe('mem://42');
    expect(decodeLiteral('literal:true')).toBe(true);
  });
});

describe('localName', () => {
  test('uri -> local name', () => {
    expect(localName('spec://Task')).toBe('Task');
    expect(localName('http://x/y#Task')).toBe('Task');
    expect(localName('ad4m://Task')).toBe('Task');
  });
});

// ---- patternToModelQuery ----

describe('patternToModelQuery', () => {
  const catalog = catalogWith(TASK_DEF, AGENT_DEF);
  const sem = semWith(TASK_DEF, AGENT_DEF);
  const okq = (p: string, env?: ReturnType<typeof t>): TranslatedQuery => {
    const r = query(sem, catalog, p, env);
    if (!r.ok) throw new Error(`refusal: ${JSON.stringify(r.refusal)}`);
    return r.value;
  };
  const refuse = (p: string, env?: ReturnType<typeof t>): string => {
    const r = query(sem, catalog, p, env);
    if (r.ok) throw new Error(`expected refusal, got ${JSON.stringify(r.value)}`);
    return get(r.refusal, S.WHAT) as string ?? '';
  };

  test('bare root -> className only', () => {
    const r = okq('/TASK');
    expect(r.classNames).toEqual(['Task']);
    expect(r.query).toEqual({});
  });

  test('field equality / set / negation -> where', () => {
    expect(okq('/TASK(TITLE="x")').query.where).toEqual({ title: 'x' });
    expect(okq('/TASK(TITLE={"a","b"})').query.where).toEqual({ title: ['a', 'b'] });
    expect(okq('/TASK(TITLE!="x")').query.where).toEqual({ title: { not: 'x' } });
    expect(okq('/TASK(TITLE!={"a","b"})').query.where).toEqual({ title: { not: ['a', 'b'] } });
  });

  test('bare field: scalar -> {contains:""}; relation -> {some:{}}; negated subtree', () => {
    // `some` compiles only for relations — on a scalar the leaf declines
    // and the post-filter fails closed. The scalar presence form the
    // executor answers is CONTAINS(v, "") — requires the triple, holds
    // for every value.
    expect(okq('/TASK(TITLE)').query.where).toEqual({ title: { contains: '' } });
    expect(okq('/TASK(ASSIGNEE)').query.where).toEqual({ assignee: { some: {} } });
    expect(okq('/TASK(~(.*,TITLE))').query.where).toEqual({ NOT: { title: { contains: '' } } });
  });

  test('relation nested pattern -> some with inner where (fields resolve on the target shape)', () => {
    const r = okq('/TASK(ASSIGNEE/(NAME="bob"))');
    expect(r.query.where).toEqual({ assignee: { some: { name: 'bob' } } });
  });

  test('or at field level -> where.OR', () => {
    const r = okq('/TASK(TITLE|PRIORITY)');
    expect(r.query.where).toEqual({
      OR: [{ title: { contains: '' } }, { priority: { contains: '' } }],
    });
    const mixed = okq('/TASK(TITLE|PRIORITY=1)');
    expect(mixed.query.where).toEqual({
      OR: [{ title: { contains: '' } }, { priority: 1 }],
    });
  });

  test('two or groups -> conjunction of disjunctions (F1)', () => {
    // (A|B),(C|D) must answer (A|B) AND (C|D) — folding every branch
    // into one OR would answer A|B|C|D
    const r = okq('/TASK((TITLE|PRIORITY),(TAGS|ASSIGNEE))');
    expect(r.query.where).toEqual({
      OR: [{ title: { contains: '' } }, { priority: { contains: '' } }],
      AND: [{ OR: [{ tags: { some: {} } }, { assignee: { some: {} } }] }],
    });
  });

  test('captures -> links + capture plan', () => {
    const r = okq('/TASK(<t:TITLE>)');
    expect(r.query.links).toEqual(['title']);
    expect(r.query.where).toEqual({ title: { contains: '' } });
    expect(r.captures).toEqual([
      { name: 't', kind: 'fields', props: ['title'], symbols: ['TITLE'] },
    ]);
  });

  test('*<c:X> idiom: capture only, no {some:{}} in where', () => {
    const r = okq('/TASK(TITLE="x",*<ts:TAGS>)');
    expect(r.query.where).toEqual({ title: 'x' });
    expect(r.query.links).toEqual(['tags']);
    expect(r.captures[0]).toMatchObject({ name: 'ts', props: ['tags'] });
  });

  test('by:$self on field -> author op; on root -> where.author', () => {
    expect(okq('/TASK(TITLE{by:$self})').query.where)
      .toEqual({ title: { contains: '', author: AGENT } });
    expect(okq('/TASK{by:$self}').query.where).toEqual({ author: AGENT });
    expect(okq('/TASK{by:"did:x:bob"}').query.where).toEqual({ author: 'did:x:bob' });
  });

  test('author capture at root', () => {
    const r = okq('/TASK{by:<a>}');
    expect(r.captures).toEqual([{ name: 'a', kind: 'author', props: [], symbols: [] }]);
  });

  test('root time test -> createdAt as epoch-ms range', () => {
    // the executor's lt/lte/gt/gte are f64; `createdAt` hydrates to an
    // RFC 3339 string and `to_f64` reaches it — so `at` is an epoch-ms
    // range on the hydrated timestamp, not a string compare
    const r = okq('/TASK{at<"2026-01-01T00:00:00Z"}');
    expect(r.query.where).toEqual({
      createdAt: { lt: Date.parse('2026-01-01T00:00:00Z') },
    });
  });

  test('union roots -> classNames', () => {
    const c2 = catalogWith(TASK_DEF, t(SD.SHAPE, undefined, t(SD.NAME, 'Note'),
      t(SD.PROPERTY, undefined, t(SD.NAME, 'body'), t(SD.TYPE, 'string'))));
    const s2 = semWith(...[TASK_DEF, t(SD.SHAPE, undefined, t(SD.NAME, 'Note'))]);
    const r = patternToModelQuery(s2, c2, '/(TASK|NOTE)', undefined, { agent: AGENT });
    if (!r.ok) throw new Error(JSON.stringify(r.refusal));
    expect(r.value.classNames.sort()).toEqual(['Note', 'Task']);
  });

  test('envelope ORDER/LIMIT/OFFSET/COUNT', () => {
    const env = t(S.ENVELOPE, undefined,
      t(S.ORDER, undefined, t(S.KEY, 'created'), t(S.DIRECTION, 'descending')),
      t(S.LIMIT, 10), t(S.OFFSET, 5), t(S.COUNT));
    const r = okq('/TASK(TITLE="x")', env);
    expect(r.query.order).toEqual([['createdAt', 'DESC']]);
    expect(r.query.limit).toBe(10);
    expect(r.query.offset).toBe(5);
    expect(r.query.count).toBe(true);
  });

  test('ORDER by a capture name maps to its property', () => {
    const env = t(S.ENVELOPE, undefined, t(S.ORDER, undefined, t(S.KEY, 't')));
    const r = okq('/TASK(<t:TITLE>)', env);
    expect(r.query.order).toEqual([['title', 'ASC']]);
  });

  test('value tests -> contains / range where ops', () => {
    expect(okq('/TASK(TITLE~"spec")').query.where).toEqual({ title: { contains: 'spec' } });
    expect(okq('/TASK(PRIORITY<5)').query.where).toEqual({ priority: { lt: 5 } });
    expect(okq('/TASK(PRIORITY>=2)').query.where).toEqual({ priority: { gte: 2 } });
    expect(refuse('/TASK(COMMENTS/(BODY~"x"))')).toBe('PATTERN/~'); // nested test unmapped
    // lt/lte/gt/gte are f64 on the wire — a string operand deserializes
    // to SubClause and matches nothing; a `~` needs a string
    expect(refuse('/TASK(TITLE<"m")')).toBe('PATTERN/<');
    expect(refuse('/TASK(TITLE~5)')).toBe('PATTERN/~');
    // value tests on a relation have no form (quantifiers are the only
    // ops a relation takes)
    expect(refuse('/TASK(ASSIGNEE~"bob")')).toBe('PATTERN/~');
  });

  test('ORDER updated -> post-hydration order (latest statement time)', () => {
    // a single `updatedAt` key would sort in the store by MIN(timestamp)
    // — the earliest statement, not `updated`. The extra `id` key makes
    // the order non-pushable so the hydrated `updatedAt` (latest
    // statement) is what sorts.
    const env = t(S.ENVELOPE, undefined, t(S.ORDER, undefined, t(S.KEY, 'updated')));
    expect(okq('/TASK(TITLE="x")', env).query.order)
      .toEqual([['updatedAt', 'ASC'], ['id', 'ASC']]);
    const envD = t(S.ENVELOPE, undefined,
      t(S.ORDER, undefined, t(S.KEY, 'updated'), t(S.DIRECTION, 'descending')));
    expect(okq('/TASK(TITLE="x")', envD).query.order)
      .toEqual([['updatedAt', 'DESC'], ['id', 'ASC']]);
  });

  test('several ORDER keys -> order entries in envelope order', () => {
    const env = t(S.ENVELOPE, undefined,
      t(S.ORDER, undefined, t(S.KEY, 'created')),
      t(S.ORDER, undefined, t(S.KEY, 't')));
    const r = okq('/TASK(<t:TITLE>)', env);
    expect(r.query.order).toEqual([['createdAt', 'ASC'], ['title', 'ASC']]);
  });

  test('FOR clips the named capture plan', () => {
    const env = t(S.ENVELOPE, undefined,
      t(S.FOR, 'c', t(S.ORDER, undefined, t(S.KEY, 'created'), t(S.DIRECTION, 'descending')),
        t(S.LIMIT, 2)));
    const r = okq('/TASK(*<c:TAGS>)', env);
    expect(r.captures[0].clip).toEqual({ orderKey: 'created', descending: true, limit: 2 });
  });

  test('refusals keep precise WHATs', () => {
    expect(refuse('/TASK(TITLE#2)')).toBe('PATTERN/#');
    expect(refuse('/TASK(%TITLE)')).toBe('PATTERN/%');
    expect(refuse('/TASK(TITLE|<c:PRIORITY>)')).toBe('PATTERN/CAPTURE'); // capture under `|`
    const envFor = t(S.ENVELOPE, undefined, t(S.FOR, 'x'));
    expect(refuse('/TASK', envFor)).toBe('ENVELOPE/FOR'); // 'x' is not a capture
  });

  test('unknown shape / field -> invalid', () => {
    const r = query(sem, catalog, '/WIDGET');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(get(r.refusal, S.WHAT)).toBe('PATTERN');
    const r2 = query(sem, catalog, '/TASK(NOSUCH=1)');
    expect(r2.ok).toBe(false);
  });
});

// ---- emitToOps ----

describe('emitToOps', () => {
  const noResolve = async () => ({ ok: true as const, value: undefined });
  const resolveAs = (name: string) =>
    async (uri: string) => ({ ok: true as const, value: uri === 'mem://1' ? name : undefined });

  test('CREATE SHAPE def -> install (registerShapes path)', async () => {
    const catalog = new ShapeCatalog();
    const r = await emitToOps([t(S.CREATE, undefined, TASK_DEF)], catalog, noResolve, NS);
    if (!r.ok) throw new Error(JSON.stringify(r.refusal));
    expect(r.value.installs).toHaveLength(1);
    expect(r.value.installs[0].shape.target_class).toBe('spec://Task');
    expect(r.value.ops).toHaveLength(0);
  });

  test('CREATE instance -> create op keyed by field names', async () => {
    const catalog = catalogWith(TASK_DEF);
    const r = await emitToOps([
      t(S.CREATE, undefined, t(SD.SHAPE, 'Task'), t(symbolName('title'), 'Write spec'),
        t(symbolName('priority'), 1)),
    ], catalog, noResolve, NS);
    if (!r.ok) throw new Error(JSON.stringify(r.refusal));
    expect(r.value.ops).toEqual([{
      op: 'create', class: 'Task',
      values: { title: 'Write spec', priority: 1 },
    }]);
  });

  test('CREATE: required field missing -> invalid', async () => {
    const catalog = catalogWith(TASK_DEF);
    const r = await emitToOps([
      t(S.CREATE, undefined, t(SD.SHAPE, 'Task')),
    ], catalog, noResolve, NS);
    expect(r.ok).toBe(false);
  });

  test('CREATE: unknown field -> invalid', async () => {
    const catalog = catalogWith(TASK_DEF);
    const r = await emitToOps([
      t(S.CREATE, undefined, t(SD.SHAPE, 'Task'), t('NOPE', 1)),
    ], catalog, noResolve, NS);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(get(r.refusal, S.WHAT)).toBe('CREATE/NOPE');
  });

  test('shape + instance in one EMIT: the instance sees the install', async () => {
    const catalog = new ShapeCatalog();
    const r = await emitToOps([
      t(S.CREATE, undefined, TASK_DEF),
      t(S.CREATE, undefined, t(SD.SHAPE, 'Task'), t(symbolName('title'), 'a')),
    ], catalog, noResolve, NS);
    if (!r.ok) throw new Error(JSON.stringify(r.refusal));
    expect(r.value.installs).toHaveLength(1);
    expect(r.value.ops[0]).toMatchObject({ op: 'create', class: 'Task' });
  });

  test('UPDATE -> set/add/remove slots; class resolved via resolveClass', async () => {
    const catalog = catalogWith(TASK_DEF);
    const r = await emitToOps([
      t(S.UPDATE, undefined, t(S.INSTANCE, 'mem://1'),
        t(S.SET, undefined, t(symbolName('title'), 'new')),
        t(S.ADD, undefined, t(symbolName('tags'), 'mem://tag1')),
        t(S.REMOVE, undefined, t(symbolName('tags'), 'mem://tag0'))),
    ], catalog, resolveAs('Task'), NS);
    if (!r.ok) throw new Error(JSON.stringify(r.refusal));
    expect(r.value.ops).toEqual([{
      op: 'update', class: 'Task', id: 'mem://1',
      set: { title: 'new' },
      add: { tags: ['mem://tag1'] },
      remove: { tags: ['mem://tag0'] },
    }]);
  });

  test('UPDATE SET on a collection -> member array', async () => {
    const catalog = catalogWith(TASK_DEF);
    const r = await emitToOps([
      t(S.UPDATE, undefined, t(S.INSTANCE, 'mem://1'),
        t(S.SET, undefined, t(symbolName('tags'), 'mem://a'))),
    ], catalog, async () => ({ ok: true as const, value: 'Task' }), NS);
    if (!r.ok) throw new Error(JSON.stringify(r.refusal));
    expect((r.value.ops[0] as { set: Record<string, unknown> }).set.tags).toEqual(['mem://a']);
  });

  test('scalar ADD -> set; scalar REMOVE=v -> not-supported', async () => {
    const catalog = catalogWith(TASK_DEF);
    const r = await emitToOps([
      t(S.UPDATE, undefined, t(S.INSTANCE, 'mem://1'),
        t(S.ADD, undefined, t(symbolName('title'), 'added'))),
    ], catalog, async () => ({ ok: true as const, value: 'Task' }), NS);
    if (!r.ok) throw new Error(JSON.stringify(r.refusal));
    expect((r.value.ops[0] as { set: Record<string, unknown> }).set)
      .toEqual({ title: 'added' });
    // a scalar REMOVE with a value has no conditional form — the executor's
    // `remove` is collections-only and `set:null` would erase whatever is
    // there
    const refused = await emitToOps([
      t(S.UPDATE, undefined, t(S.INSTANCE, 'mem://1'),
        t(S.REMOVE, undefined, t(symbolName('priority'), 3))),
    ], catalog, async () => ({ ok: true as const, value: 'Task' }), NS);
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(get(refused.refusal, 'KIND')).toBe('not-supported');
    }
  });

  test('scalar REMOVE (no value) -> set null', async () => {
    const catalog = catalogWith(TASK_DEF);
    const r = await emitToOps([
      t(S.UPDATE, undefined, t(S.INSTANCE, 'mem://1'),
        t(S.REMOVE, undefined, t(symbolName('priority')))),
    ], catalog, async () => ({ ok: true as const, value: 'Task' }), NS);
    if (!r.ok) throw new Error(JSON.stringify(r.refusal));
    expect((r.value.ops[0] as { set: Record<string, unknown> }).set)
      .toEqual({ priority: null });
  });

  test('DELETE -> delete op', async () => {
    const catalog = catalogWith(TASK_DEF);
    const r = await emitToOps([
      t(S.DELETE, undefined, t(S.INSTANCE, 'mem://1')),
    ], catalog, async () => ({ ok: true as const, value: 'Task' }), NS);
    if (!r.ok) throw new Error(JSON.stringify(r.refusal));
    expect(r.value.ops).toEqual([{ op: 'delete', class: 'Task', id: 'mem://1' }]);
  });

  test('BATCH flattens into one op list', async () => {
    const catalog = catalogWith(TASK_DEF);
    const r = await emitToOps([
      t(S.BATCH, undefined,
        t(S.CREATE, undefined, t(SD.SHAPE, 'Task'), t(symbolName('title'), 'a')),
        t(S.DELETE, undefined, t(S.INSTANCE, 'mem://9'))),
    ], catalog, async () => ({ ok: true as const, value: 'Task' }), NS);
    if (!r.ok) throw new Error(JSON.stringify(r.refusal));
    expect(r.value.ops).toHaveLength(2);
    expect(r.value.ops[0].op).toBe('create');
    expect(r.value.ops[1].op).toBe('delete');
  });

  test('CREATE(FLOW) -> install-flow op', async () => {
    const def = t(SD.FLOW, undefined, t(SD.NAME, 'f'));
    const r = await emitToOps([
      t(S.CREATE, undefined, def),
    ], new ShapeCatalog(), noResolve, NS);
    if (!r.ok) throw new Error(JSON.stringify(r.refusal));
    expect(r.value.flowOps).toEqual([{ kind: 'install-flow', def }]);
    expect(r.value.ops).toHaveLength(0);
  });

  test('PROPOSE -> propose op; missing RUN is invalid EMIT/PROPOSE/RUN', async () => {
    const r = await emitToOps([
      t('PROPOSE', undefined, t(SD.RUN, 'mem://9'), t(SD.TO_STATE, 'done')),
    ], new ShapeCatalog(), noResolve, NS);
    if (!r.ok) throw new Error(JSON.stringify(r.refusal));
    expect(r.value.flowOps).toEqual([{ kind: 'propose', run: 'mem://9', toState: 'done' }]);

    const bad = await emitToOps([t('PROPOSE', undefined, t(S.INSTANCE, 'x'))],
      new ShapeCatalog(), noResolve, NS);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(get(bad.refusal, S.WHAT)).toBe('EMIT/PROPOSE/RUN');
  });
});

// ---- rowsToMatches ----

describe('rowsToMatches', () => {
  const captures = [{
    name: 't', kind: 'fields' as const, props: ['title'], symbols: ['TITLE'],
  }];

  test('row -> INSTANCE+SHAPE+capture children with link provenance', () => {
    const inst = {
      id: 'mem://1', __subjectClass: 'spec://Task',
      title: 'Write spec',
      __links: {
        title: [{
          author: 'did:test:alice', timestamp: '2026-01-01T00:00:00Z',
          data: { source: 'mem://1', predicate: 'spec://title', target: 'literal:string:Write%20spec' },
          proof: { key: 'k', signature: 'sig', valid: true, invalid: false },
          status: null,
        }],
      },
    };
    const [m] = rowsToMatches([inst], captures, 'Task');
    expect(get(m, S.INSTANCE)).toBe('mem://1');
    expect(get(m, S.SHAPE)).toBe('Task');
    const cap = m.children!.find(c => c.symbol === 't')!;
    const titleNode = cap.children!.find(c => c.symbol === 'TITLE')!;
    expect(titleNode.value).toBe('Write spec');
    expect(titleNode.provenance?.author).toBe('did:test:alice');
    expect(titleNode.provenance?.proof?.signature).toBe('sig');
  });

  test('no __links -> capture children without provenance', () => {
    const inst = { id: 'mem://2', __subjectClass: 'spec://Task', title: 'x' };
    const [m] = rowsToMatches([inst], captures, 'Task');
    const cap = m.children!.find(c => c.symbol === 't')!;
    expect(cap.children![0].value).toBe('x');
    expect(cap.children![0].provenance).toBeUndefined();
  });

  test('author capture uses the row author', () => {
    const inst = { id: 'mem://3', __subjectClass: 'spec://Task', author: 'did:test:alice' };
    const [m] = rowsToMatches([inst],
      [{ name: 'a', kind: 'author' as const, props: [], symbols: [] }], 'Task');
    const cap = m.children!.find(c => c.symbol === 'a')!;
    expect(cap.value).toBe('did:test:alice');
  });
});
