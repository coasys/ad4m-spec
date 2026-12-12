import { describe, test, expect } from 'vitest';
import { t } from '@ad4m-spec/core';
import { matchPattern, substitute } from '@ad4m-spec/conformance';

const b = () => new Map<string, unknown>();

describe('matchPattern', () => {
  test('literal structure, wildcard symbol, any value', () => {
    const a = t('MATCHES', undefined, t('MATCH', undefined, t('INSTANCE', 'mem://1')));
    expect(matchPattern(a, {
      symbol: 'MATCHES',
      children: [{ symbol: '*', children: '*' }],
    }, b()).ok).toBe(true);
    expect(matchPattern(a, {
      symbol: 'MATCHES',
      children: [{ symbol: 'MATCH', children: [
        { symbol: 'INSTANCE', value: '*' }] }],
    }, b()).ok).toBe(true);
    expect(matchPattern(a, { symbol: 'RECEIPT' }, b()).ok).toBe(false);
  });

  test('$var binds once then compares', () => {
    const a = t('RECEIPT', undefined, t('ID', 'mem://7'));
    const binds = b();
    expect(matchPattern(a, {
      symbol: 'RECEIPT', children: [{ symbol: 'ID', value: '$x' }],
    }, binds).ok).toBe(true);
    expect(binds.get('x')).toBe('mem://7');

    expect(matchPattern(a, {
      symbol: 'RECEIPT', children: [{ symbol: 'ID', value: '$x' }],
    }, binds).ok).toBe(true);
    const other = t('RECEIPT', undefined, t('ID', 'mem://9'));
    expect(matchPattern(other, {
      symbol: 'RECEIPT', children: [{ symbol: 'ID', value: '$x' }],
    }, binds).ok).toBe(false);
  });

  test('HANDLE binding is reported for subscription', () => {
    const a = t('MATCHES', undefined, t('HANDLE', 'live-3'));
    const res = matchPattern(a, {
      symbol: 'MATCHES', children: [{ symbol: 'HANDLE', value: '$h' }],
    }, b());
    expect(res.handles).toEqual([{ name: 'h', value: 'live-3' }]);
  });

  test('... allows trailing children', () => {
    const a = t('R', undefined, t('KIND', 'invalid'), t('WHAT', 'X'), t('MESSAGE', 'm'));
    expect(matchPattern(a, {
      symbol: 'R', children: [
        { symbol: 'KIND', value: 'invalid' },
        { symbol: 'WHAT', value: 'X' },
        '...',
      ],
    }, b()).ok).toBe(true);
    // without '...', exact length required
    expect(matchPattern(a, {
      symbol: 'R', children: [
        { symbol: 'KIND', value: 'invalid' },
        { symbol: 'WHAT', value: 'X' },
      ],
    }, b()).ok).toBe(false);
  });

  test('provenance matching', () => {
    const a = {
      symbol: 'X', value: 'v',
      provenance: { author: 'did:a', time: 'T' },
    };
    expect(matchPattern(a, { symbol: 'X', provenance: '*' }, b()).ok).toBe(true);
    expect(matchPattern(a, {
      symbol: 'X', provenance: { author: 'did:a', time: '*' },
    }, b()).ok).toBe(true);
    expect(matchPattern(a, {
      symbol: 'X', provenance: { author: 'did:b' },
    }, b()).ok).toBe(false);
    const bare = t('X', 'v');
    expect(matchPattern(bare, { symbol: 'X', provenance: '*' }, b()).ok).toBe(false);
  });
});

describe('substitute', () => {
  test('replaces bound $vars anywhere in the tree', () => {
    const binds = b();
    binds.set('addr', 'mem://4');
    const out = substitute(
      t('UPDATE', undefined, t('INSTANCE', '$addr'), t('SET', undefined, t('X', 1))),
      binds,
    ) as ReturnType<typeof t>;
    expect(out.children![0].value).toBe('mem://4');
  });
  test('unbound $var throws', () => {
    expect(() => substitute(t('INSTANCE', '$nope'), b())).toThrow(/unbound/);
  });
});
