import { describe, expect, it } from 'vitest';
import { starFormToSet } from '../src/scope.js';

// The Ceptr star form We's backend-scope hydrates with (SEMTREE-VIEW.md), read as the annotated set.
describe('starFormToSet', () => {
  it('every child, captured when named → optional captures', () => {
    expect(starFormToSet('/POLL(<question:QUESTION>|<votes:VOTES>|.)*')).toBe('/POLL(<question:QUESTION?>,<votes:VOTES?>)');
    expect(starFormToSet('/POLL(.)*')).toBe('/POLL');
  });
  it('narrowed by one value test', () => {
    expect(starFormToSet('/POLL((<q:QUESTION>|<s:STATUS>|.)*,<s:STATUS="open">,(<q:QUESTION>|<s:STATUS>|.)*)')).toBe(
      '/POLL(<q:QUESTION?>,<s:STATUS="open">)',
    );
  });
  it('leaves the annotated surface alone', () => {
    expect(starFormToSet('/POLL(STATUS="open")')).toBe('/POLL(STATUS="open")');
  });
});
