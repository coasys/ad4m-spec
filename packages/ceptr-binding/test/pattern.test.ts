import { describe, test, expect } from 'vitest';
import {
  scanUnsupported, normalizePattern, captureNames,
} from '@ad4m-spec/ceptr-binding';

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
