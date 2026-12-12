/**
 * home.ts — the home scope: one per agent, on its node.
 *
 * The home scope answers `ASK /ME` (who am I) and `ASK /SCOPE` (the
 * agent's neighbourhoods — live, so joining and leaving re-answer);
 * `EMIT CREATE(SCOPE …)` mints a neighbourhood and joins it;
 * `EMIT JOIN(ADDRESS …)` joins one that already exists on the shared
 * registry; `EMIT LEAVE(ADDRESS …)` drops it. `PUBLISH` is refused
 * not-supported here — a neighbourhood exists the moment it is
 * created; there is nothing to publish it *to* in memory.
 *
 * The scope handed out for a neighbourhood address is an ordinary
 * `MemoryScope` view over a shared store: pass the same
 * `NeighbourhoodRegistry` to several homes and the agents meet in
 * the neighbourhoods they share. A home is single-agent — `as()` is
 * inherited but only meaningful for reaching *neighbourhood* views;
 * another agent's home is another `createMemoryHome`.
 */

import {
  type Tree, type Scope, t, child, get, refusal, receipt, S, SD,
} from '@ad4m-spec/core';
import {
  MemoryScope, newStore,
  type MemoryScopeOptions, type ScopeStore, type Shadow,
  type StoredInstance,
} from './memory-scope.js';

/** Where neighbourhood addresses point at their stores. Shared by
 *  homes that should see the same neighbourhoods. */
export interface NeighbourhoodRegistry {
  stores: Map<string, ScopeStore>;
  counter: number;
}

export function createNeighbourhoodRegistry(): NeighbourhoodRegistry {
  return { stores: new Map(), counter: 0 };
}

export interface MemoryHomeOptions {
  /** The agent this home belongs to. */
  agent: string;
  clock?: () => string;
  /** Shared registry; pass the same one to other agents' homes so a
   *  JOIN here reaches neighbourhoods they created. Defaults to a
   *  fresh registry (a lone node). */
  neighbourhoods?: NeighbourhoodRegistry;
}

export interface MemoryHome {
  scope: Scope;
  /** A view of a joined neighbourhood as this home's agent —
   *  undefined when the address is not in the /SCOPE list. */
  neighbourhood(address: string): Scope | undefined;
}

export function createMemoryHome(opts: MemoryHomeOptions): MemoryHome {
  const registry = opts.neighbourhoods ?? createNeighbourhoodRegistry();
  const home = new HomeScope(opts, registry);
  return {
    scope: home,
    neighbourhood: (address: string) => home.neighbourhoodView(address),
  };
}

class HomeScope extends MemoryScope {
  private readonly registry: NeighbourhoodRegistry;
  /** Neighbourhood addresses this agent belongs to, in join order —
   *  also the membership check for `neighbourhood()`. The /SCOPE
   *  instances in the store mirror this list. */
  private readonly joined = new Set<string>();

  constructor(opts: MemoryScopeOptions, registry: NeighbourhoodRegistry) {
    super({ ...opts, address: 'mem://home' });
    this.registry = registry;
    // The /ME instance exists from the start: who this home's agent is.
    const tree: Tree = {
      symbol: 'ME',
      value: 'me://self',
      children: [t('AGENT', this.agent)],
      provenance: { author: this.agent, time: this.clock() },
    };
    this.store.instances.set('me://self', {
      address: 'me://self', tree, seq: ++this.store.seqCounter,
    });
  }

  protected override capsExtra(): Tree[] {
    return [t('HOME')];
  }

  /** The scope view for a joined neighbourhood address. */
  neighbourhoodView(address: string): Scope | undefined {
    const store = this.registry.stores.get(address);
    if (store === undefined || !this.joined.has(address)) return undefined;
    return new MemoryScope({
      agent: this.agent, address, clock: this.clock, store,
    });
  }

  protected override applyCreate(
    op: Tree, shadow: Shadow, emitter: string, now: string, ids: string[],
  ): Tree | undefined {
    const first = op.children?.[0];
    if (first?.symbol === S.SCOPE) {
      return this.createScope(first, shadow, emitter, now, ids);
    }
    return super.applyCreate(op, shadow, emitter, now, ids);
  }

  protected override applyOp(
    op: Tree, shadow: Shadow, emitter: string, now: string, ids: string[],
  ): Tree | undefined {
    switch (op.symbol) {
      case 'JOIN': return this.applyJoin(op, shadow, now, ids);
      case 'LEAVE': return this.applyLeave(op, shadow, ids);
      default: return super.applyOp(op, shadow, emitter, now, ids);
    }
  }

  /** `CREATE ( SCOPE ( ?NAME "n" ) )` — mint a neighbourhood on the
   *  registry and join it. The minted store is a plain scope store;
   *  the first view into it installs whatever social DNA it wants. */
  private createScope(
    node: Tree, shadow: Shadow, emitter: string, now: string, ids: string[],
  ): Tree | undefined {
    const name = get(node, SD.NAME);
    if (name !== undefined && typeof name !== 'string') {
      return refusal('invalid', 'CREATE/SCOPE/NAME', 'NAME takes a string');
    }
    const address = `nh://${++this.registry.counter}`;
    this.registry.stores.set(address, newStore());
    this.joinScope(shadow, address, name, emitter, now);
    ids.push(address);
    return undefined;
  }

  /** `EMIT ( JOIN ( ADDRESS <addr> ) )` — the neighbourhood must
   *  exist on the shared registry and not already be joined. */
  private applyJoin(
    op: Tree, shadow: Shadow, now: string, ids: string[],
  ): Tree | undefined {
    const addr = get(op, S.ADDRESS);
    if (typeof addr !== 'string') {
      return refusal('invalid', 'JOIN/ADDRESS', 'JOIN needs an ADDRESS');
    }
    if (!this.registry.stores.has(addr)) {
      return refusal('not-found', 'JOIN/ADDRESS', `no neighbourhood ${addr}`);
    }
    if (this.joined.has(addr)) {
      return refusal('already-exists', 'JOIN/ADDRESS', `already a member of ${addr}`);
    }
    this.joinScope(shadow, addr, undefined, this.agent, now);
    ids.push(addr);
    return undefined;
  }

  /** `EMIT ( LEAVE ( ADDRESS <addr> ) )` — drops the /SCOPE instance. */
  private applyLeave(
    op: Tree, shadow: Shadow, ids: string[],
  ): Tree | undefined {
    const addr = get(op, S.ADDRESS);
    if (typeof addr !== 'string') {
      return refusal('invalid', 'LEAVE/ADDRESS', 'LEAVE needs an ADDRESS');
    }
    if (!this.joined.has(addr)) {
      return refusal('not-found', 'LEAVE/ADDRESS', `not a member of ${addr}`);
    }
    shadow.instances.delete(this.scopeInstanceAddr(addr));
    this.joined.delete(addr);
    ids.push(addr);
    return undefined;
  }

  private scopeInstanceAddr(address: string): string {
    return `scope:${address}`;
  }

  private joinScope(
    shadow: Shadow, address: string, name: string | undefined,
    emitter: string, now: string,
  ): void {
    const kids: Tree[] = [t('ADDRESS', address)];
    if (name !== undefined) kids.push(t(SD.NAME, name));
    const tree: Tree = {
      symbol: 'SCOPE', value: this.scopeInstanceAddr(address), children: kids,
      provenance: { author: emitter, time: now },
    };
    shadow.instances.set(this.scopeInstanceAddr(address), {
      address: this.scopeInstanceAddr(address), tree, seq: ++this.store.seqCounter,
    });
    this.joined.add(address);
  }
}
