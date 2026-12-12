import { describe, test, expect } from 'vitest';
import { t, treeEqual } from '@ad4m-spec/core';
import {
  createBindingTable, toSem, fromSem,
} from '@ad4m-spec/ceptr-binding';

describe('toSem/fromSem round-trip', () => {
  test('tree survives the trip, provenance included', () => {
    const sem = createBindingTable();
    const tree = t('TASK', undefined,
      t('TITLE', 'A'),
      {
        symbol: 'STATUS', value: 'done',
        provenance: { author: 'did:test:a', time: '2026-12-12T00:00:00Z' },
      });
    const back = fromSem(toSem(tree, sem), sem);
    expect(treeEqual(tree, back)).toBe(true);
  });
});
