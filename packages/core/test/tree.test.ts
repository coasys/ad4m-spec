import { describe, test, expect } from 'vitest';
import {
  t, child, children, get, cloneTree, treeEqual, answerHash,
} from '@ad4m-spec/core';

describe('tree helpers', () => {
  test('t/child/children/get', () => {
    const tree = t('A', undefined,
      t('B', 'one'), t('B', 'two'), t('C', undefined, t('D', 1)));
    expect(child(tree, 'B')?.value).toBe('one');
    expect(children(tree, 'B').map(c => c.value)).toEqual(['one', 'two']);
    expect(get(tree, 'B')).toBe('one');
    expect(get(tree, 'X')).toBeUndefined();
    expect(child(tree, 'C')?.children?.[0]?.value).toBe(1);
  });

  test('cloneTree is deep', () => {
    const a = t('A', undefined, t('B', 'x'));
    const b = cloneTree(a);
    b.children![0].value = 'y';
    expect(a.children![0].value).toBe('x');
    expect(treeEqual(a, a)).toBe(true);
    expect(treeEqual(a, b)).toBe(false);
  });
});

describe('answerHash', () => {
  test('deterministic and sensitive to order', () => {
    const a = t('MATCHES', undefined, t('MATCH', undefined, t('INSTANCE', 'mem://1')));
    const b = t('MATCHES', undefined, t('MATCH', undefined, t('INSTANCE', 'mem://1')));
    expect(answerHash(a)).toBe(answerHash(b));

    const c = t('MATCHES', undefined,
      t('MATCH', undefined, t('INSTANCE', 'mem://1'), t('INSTANCE', 'mem://2')));
    const d = t('MATCHES', undefined,
      t('MATCH', undefined, t('INSTANCE', 'mem://2'), t('INSTANCE', 'mem://1')));
    expect(answerHash(c)).not.toBe(answerHash(d));
  });

  test('provenance participates in the hash', () => {
    const base = t('M', undefined, t('X', 'v'));
    const signed = t('M', undefined,
      { symbol: 'X', value: 'v', provenance: { author: 'a', time: 't' } });
    expect(answerHash(base)).not.toBe(answerHash(signed));
  });
});
