import { describe, test, expect } from 'vitest';
import {
  scanUnsupported, normalizePattern, captureNames,
  createBindingTable, ensureSymbol, parsePattern, patternToAst,
} from '@ad4m-spec/ceptr-binding';

function ast(pattern: string) {
  const sem = createBindingTable();
  for (const s of ['TASK', 'TITLE', 'STATUS', 'PRIORITY', 'COMMENTS', 'COMMENT', 'BODY']) {
    ensureSymbol(sem, s);
  }
  return patternToAst(sem, parsePattern(sem, pattern));
}

describe('scanUnsupported', () => {
  test('flags spec value tests and count captures', () => {
    expect(scanUnsupported('/TASK(TITLE~"x")')).toBe('~');
    expect(scanUnsupported('/TASK(VALUE<5)')).toBe('<');
    expect(scanUnsupported('/TASK(VALUE>=5)')).toBe('>');
    expect(scanUnsupported('/TASK(#<n:COMMENT>)')).toBe('#');
  });

  test('clean patterns pass', () => {
    expect(scanUnsupported('/TASK')).toBeNull();
    expect(scanUnsupported('/TASK(.*,STATUS="done")')).toBeNull();
    expect(scanUnsupported('/TASK{by:$self}')).toBeNull();
    // < > inside provenance clauses are level/at syntax, not value tests
    expect(scanUnsupported('/TASK{level>=2}')).toBeNull();
    expect(scanUnsupported('/TASK{at<"2026-01-01"}')).toBeNull();
    // < inside a capture is not a value test
    expect(scanUnsupported('/TASK(<t:TITLE>)')).toBeNull();
    // ~ on a group is negation (supported), not contains
    expect(scanUnsupported('/TASK(~(.*,STATUS))')).toBeNull();
  });
});

describe('normalizePattern', () => {
  test('label( -> label/(', () => {
    expect(normalizePattern('/TASK(STATUS="done")')).toBe('/TASK/(STATUS="done")');
  });
  test('*<c:X> -> (<c:X>|.)*', () => {
    expect(normalizePattern('/TASK(*<c:COMMENT>)')).toBe('/TASK/((<c:COMMENT>|.)*)');
  });
});

describe('captureNames', () => {
  test('collects <name:...> and by:<name>', () => {
    expect(captureNames('/TASK(<t:TITLE>,*<c:COMMENT>)')).toEqual(['t', 'c']);
    expect(captureNames('/TASK{by:<w>}')).toEqual(['w']);
  });
});

describe('patternToAst', () => {
  test('bare instance: leading / is consumed, not a descend node', () => {
    expect(ast('/TASK')).toEqual({
      kind: 'symbol', symbols: ['TASK'], negated: false, prov: [],
    });
  });

  test('root alternation', () => {
    expect(ast('/TASK|COMMENT')).toEqual({
      kind: 'or',
      branches: [
        { kind: 'symbol', symbols: ['TASK'], negated: false, prov: [] },
        { kind: 'symbol', symbols: ['COMMENT'], negated: false, prov: [] },
      ],
    });
  });

  test('field value + star capture', () => {
    expect(ast('/TASK(STATUS="done",*<c:COMMENTS>)')).toEqual({
      kind: 'symbol', symbols: ['TASK'], negated: false, prov: [],
      of: {
        kind: 'sequence',
        items: [
          { kind: 'value', field: 'STATUS', negated: false, values: ['done'], prov: [] },
          {
            kind: 'repeat', op: '*',
            of: {
              kind: 'or',
              branches: [
                { kind: 'group', capture: 'c', of: { kind: 'symbol', symbols: ['COMMENTS'], negated: false, prov: [] } },
                { kind: 'any', prov: [] },
              ],
            },
          },
        ],
      },
    });
  });

  test('root provenance', () => {
    expect(ast('/TASK{by:$self}')).toEqual({
      kind: 'symbol', symbols: ['TASK'], negated: false,
      prov: [{ kind: 'by', by: { type: 'self' } }],
    });
  });

  test('negated field presence', () => {
    expect(ast('/TASK(~(.*,PRIORITY))')).toMatchObject({
      kind: 'symbol',
      of: {
        kind: 'not',
        of: {
          kind: 'sequence',
          items: [
            { kind: 'repeat', op: '*', of: { kind: 'any' } },
            { kind: 'symbol', symbols: ['PRIORITY'] },
          ],
        },
      },
    });
  });

  test('value set and negated value', () => {
    expect(ast('/TASK(STATUS={"a","b"},TITLE!="x")')).toMatchObject({
      kind: 'symbol',
      of: {
        kind: 'sequence',
        items: [
          { kind: 'value', field: 'STATUS', values: ['a', 'b'], negated: false },
          { kind: 'value', field: 'TITLE', values: ['x'], negated: true },
        ],
      },
    });
  });
});
