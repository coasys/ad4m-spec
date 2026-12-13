/**
 * home.ts — the home scope: one per agent, on its node.
 *
 * The home scope answers `ASK /ME` (who am I) and `ASK /SCOPE` (the
 * agent's neighbourhoods — live, so joining and leaving re-answer);
 * `EMIT CREATE(SCOPE …)` mints a neighbourhood and joins it;
 * `EMIT JOIN(ADDRESS …)` joins one that already exists on the shared
 * registry; `EMIT LEAVE(ADDRESS …)` drops it.
 *
 * Local scopes: `CREATE ( SCOPE ( ?NAME, LOCAL ) )` makes a scope on this
 * node only (`mem://local/<n>`), not on the registry; nobody can JOIN it.
 * `EMIT ( PUBLISH ( ADDRESS <local> ) )` puts that same store on the
 * registry under a fresh `nh://` address (the receipt ID). Every /SCOPE
 * instance carries `ADDRESS` (how others reach it: the shared address
 * once there is one), `LOCAL` (this node's address for it, which never
 * changes) and `SHARED` when it is on the registry. JOIN takes a shared
 * address; LEAVE, PUBLISH and `neighbourhood()` take either.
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
  /** Every agent's public profile (the agent language): `PROFILE`
   *  trees by DID, written by `EMIT PROFILE(ENTRY…)`. */
  profiles?: Map<string, Tree>;
  /** RESOLVE `mem` content, shared like a public language: what one
   *  home PUTs, another can GET. */
  blobs?: ScopeStore['blobs'];
}

export function createNeighbourhoodRegistry(): NeighbourhoodRegistry {
  return { stores: new Map(), counter: 0, profiles: new Map(), blobs: new Map() };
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
  /** Local scopes' stores (never on the registry until PUBLISH). */
  private readonly localStores = new Map<string, ScopeStore>();
  /** Any address this home knows a scope by → its LOCAL address. */
  private readonly aliases = new Map<string, string>();
  private localCounter = 0;

  constructor(opts: MemoryScopeOptions, registry: NeighbourhoodRegistry) {
    super({ ...opts, address: 'mem://home' });
    this.registry = registry;
    // Expressions are public: every home on the registry reads the same `mem` language.
    this.store.blobs = (registry.blobs ??= this.store.blobs);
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
    const local = this.aliases.get(address);
    if (local === undefined || !this.joined.has(local)) return undefined;
    const store = this.localStores.get(local) ?? this.registry.stores.get(local);
    if (store === undefined) return undefined;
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
      case 'PUBLISH': return this.applyPublish(op, shadow, now, ids);
      case 'PROFILE': return this.applyProfile(op, shadow, now, ids);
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
    const local = child(node, 'LOCAL') !== undefined;
    if (local) {
      const address = `mem://local/${++this.localCounter}`;
      this.localStores.set(address, newStore());
      this.joinScope(shadow, address, name, emitter, now, undefined);
      ids.push(address);
      return undefined;
    }
    const address = `nh://${++this.registry.counter}`;
    this.registry.stores.set(address, newStore());
    this.joinScope(shadow, address, name, emitter, now, address);
    ids.push(address);
    return undefined;
  }

  /** Mirror the registry's profiles into this home's store, so
   *  `ASK /PROFILE(AGENT="did")` sees every agent's, as an agent
   *  language would. */
  override send(signal: Tree): Promise<Tree> {
    const profiles = this.registry.profiles;
    if (profiles !== undefined) {
      for (const [did, tree] of profiles) {
        const key = `profile:${did}`;
        const cur = this.store.instances.get(key);
        if (cur?.tree === tree) continue;
        this.store.instances.set(key, { address: key, tree, seq: cur?.seq ?? ++this.store.seqCounter });
      }
    }
    return super.send(signal);
  }

  /** `EMIT ( PROFILE ( ENTRY ( SOURCE, KEY, VALUE )… ) )` — replace this
   *  agent's whole public profile. */
  private applyProfile(
    op: Tree, shadow: Shadow, now: string, ids: string[],
  ): Tree | undefined {
    const kids: Tree[] = [t('AGENT', this.agent)];
    for (const e of op.children ?? []) {
      const ok = e.symbol === 'ENTRY'
        && ['SOURCE', S.KEY, S.VALUE].every(k => typeof get(e, k) === 'string');
      if (!ok) return refusal('invalid', 'PROFILE/ENTRY', 'ENTRY needs SOURCE, KEY and VALUE strings');
      kids.push(t('ENTRY', undefined, t('SOURCE', get(e, 'SOURCE') as string),
        t(S.KEY, get(e, S.KEY) as string), t(S.VALUE, get(e, S.VALUE) as string)));
    }
    const key = `profile:${this.agent}`;
    const tree: Tree = { symbol: 'PROFILE', value: key, children: kids, provenance: { author: this.agent, time: now } };
    shadow.instances.set(key, { address: key, tree, seq: ++this.store.seqCounter });
    (this.registry.profiles ??= new Map()).set(this.agent, tree);
    ids.push(key);
    return undefined;
  }

  /** `EMIT ( PUBLISH ( ADDRESS <local> ) )` — put a local scope's store
   *  on the registry; the receipt ID is its new shared address. The
   *  LOCAL address keeps working. */
  private applyPublish(
    op: Tree, shadow: Shadow, now: string, ids: string[],
  ): Tree | undefined {
    const addr = get(op, S.ADDRESS);
    if (typeof addr !== 'string') {
      return refusal('invalid', 'PUBLISH/ADDRESS', 'PUBLISH needs an ADDRESS');
    }
    const local = this.aliases.get(addr);
    if (local === undefined || !this.joined.has(local)) {
      return refusal('not-found', 'PUBLISH/ADDRESS', `no scope ${addr} on this node`);
    }
    const store = this.localStores.get(local);
    if (store === undefined) {
      return refusal('already-exists', 'PUBLISH/ADDRESS', `${addr} is already shared`);
    }
    const shared = `nh://${++this.registry.counter}`;
    this.registry.stores.set(shared, store);
    this.localStores.delete(local);
    // The store now lives on the registry; the local address still names it.
    this.registry.stores.set(local, store);
    const prev = shadow.instances.get(this.scopeInstanceAddr(local));
    const name = prev ? get(prev.tree, SD.NAME) : undefined;
    this.joinScope(shadow, local, typeof name === 'string' ? name : undefined,
      prev?.tree.provenance?.author ?? this.agent, now, shared);
    ids.push(shared);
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
    if (this.aliases.has(addr) && this.joined.has(this.aliases.get(addr)!)) {
      return refusal('already-exists', 'JOIN/ADDRESS', `already a member of ${addr}`);
    }
    this.joinScope(shadow, addr, undefined, this.agent, now, addr);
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
    const local = this.aliases.get(addr);
    if (local === undefined || !this.joined.has(local)) {
      return refusal('not-found', 'LEAVE/ADDRESS', `not a member of ${addr}`);
    }
    shadow.instances.delete(this.scopeInstanceAddr(local));
    this.joined.delete(local);
    for (const [a, l] of [...this.aliases]) if (l === local) this.aliases.delete(a);
    this.localStores.delete(local);
    ids.push(addr);
    return undefined;
  }

  private scopeInstanceAddr(address: string): string {
    return `scope:${address}`;
  }

  /** Write (or rewrite) the /SCOPE instance of the scope whose LOCAL
   *  address is `local`; `shared` = its registry address, if any. */
  private joinScope(
    shadow: Shadow, local: string, name: string | undefined,
    emitter: string, now: string, shared: string | undefined,
  ): void {
    const kids: Tree[] = [t('ADDRESS', shared ?? local), t('LOCAL', local)];
    if (shared !== undefined) kids.push(t('SHARED'));
    if (name !== undefined) kids.push(t(SD.NAME, name));
    const key = this.scopeInstanceAddr(local);
    const prev = shadow.instances.get(key);
    const tree: Tree = {
      symbol: 'SCOPE', value: key, children: kids,
      provenance: prev?.tree.provenance ?? { author: emitter, time: now },
    };
    shadow.instances.set(key, { address: key, tree, seq: prev?.seq ?? ++this.store.seqCounter });
    this.joined.add(local);
    this.aliases.set(local, local);
    if (shared !== undefined) this.aliases.set(shared, local);
  }
}
