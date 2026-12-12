import { test, expect } from 'vitest';
import { createMemoryHome, createNeighbourhoodRegistry } from '@ad4m-spec/memory-scope';
import { get, receiptIds } from '@ad4m-spec/core';
import type { Tree } from '@ad4m-spec/core';

const emit = (...ops: Tree[]) => ({ symbol: 'EMIT', children: ops });
const ask = (pattern: string, extra: Tree[] = []): Tree => ({
  symbol: 'ASK', children: [{ symbol: 'PATTERN', value: pattern }, ...extra],
});

test('two homes share a neighbourhood through the registry', async () => {
  const registry = createNeighbourhoodRegistry();
  const alice = createMemoryHome({ agent: 'did:test:alice', neighbourhoods: registry });
  const bob = createMemoryHome({ agent: 'did:test:bob', neighbourhoods: registry });

  // alice mints a neighbourhood
  const create = await alice.scope.send(emit({
    symbol: 'CREATE',
    children: [{ symbol: 'SCOPE', children: [{ symbol: 'NAME', value: 'team' }] }],
  }));
  const addr = receiptIds(create)[0]!;
  expect(addr).toMatch(/^nh:\/\//);

  // bob can join it through the shared registry
  const join = await bob.scope.send(emit({
    symbol: 'JOIN', children: [{ symbol: 'ADDRESS', value: addr }],
  }));
  expect(join.symbol).toBe('RECEIPT');

  // both /SCOPE lists contain it
  for (const home of [alice, bob]) {
    const answer = await home.scope.send(ask('/SCOPE(<a:ADDRESS>)'));
    expect(answer.children?.length).toBe(1);
    const cap = answer.children![0]!.children!.find(c => c.symbol === 'a');
    expect(get(cap!, 'ADDRESS')).toBe(addr);
  }

  // the handed-out scope is a real scope both can write to and read from
  const nhAlice = alice.neighbourhood(addr)!;
  const nhBob = bob.neighbourhood(addr)!;
  await nhAlice.send(emit({
    symbol: 'CREATE',
    children: [{
      symbol: 'SHAPE',
      children: [
        { symbol: 'NAME', value: 'Task' },
        { symbol: 'PROPERTY', children: [
          { symbol: 'NAME', value: 'title' },
          { symbol: 'TYPE', value: 'string' },
          { symbol: 'REQUIRED' }] },
      ],
    }],
  }));
  await nhAlice.send(emit({
    symbol: 'CREATE',
    children: [
      { symbol: 'SHAPE', value: 'Task' },
      { symbol: 'TITLE', value: 'hello' },
    ],
  }));
  const seen = await nhBob.send(ask('/TASK'));
  expect(seen.children?.length).toBe(1);
  expect(seen.children![0]!.children?.[0]!.value).not.toBe(addr);

  // a neighbourhood not joined is not handed out
  expect(alice.neighbourhood('nh://nope')).toBeUndefined();

  // bob leaves: gone from his list, still on alice's
  await bob.scope.send(emit({
    symbol: 'LEAVE', children: [{ symbol: 'ADDRESS', value: addr }],
  }));
  expect(bob.neighbourhood(addr)).toBeUndefined();
  const after = await bob.scope.send(ask('/SCOPE'));
  expect(after.children?.length ?? 0).toBe(0);
});

test('home scopes on separate registries cannot join each other', async () => {
  const alice = createMemoryHome({ agent: 'did:test:alice' });
  const bob = createMemoryHome({ agent: 'did:test:bob' });
  const create = await alice.scope.send(emit({
    symbol: 'CREATE',
    children: [{ symbol: 'SCOPE' }],
  }));
  const addr = receiptIds(create)[0]!;
  const join = await bob.scope.send(emit({
    symbol: 'JOIN', children: [{ symbol: 'ADDRESS', value: addr }],
  }));
  expect(join.symbol).toBe('REFUSAL');
});
