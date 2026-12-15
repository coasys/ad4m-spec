/**
 * host.ts — an in-process stand-in for the Moss renderer's semtree bus.
 *
 * Moss cannot run headless (Electron + Holochain conductor + iframes), so
 * this shim plays the host side of `SemTreeServices` for N "applets" in
 * one process. Written from the API contract (weave-api.ts) and the
 * documented behaviour of branch `semtree` @ 9bfea31, not from its code:
 *   - one shared SemTable; registerDefinitions is idempotent by label;
 *   - publish buffers the tree (bounded ring, default 1000) and pushes it
 *     to every subscription whose pattern matches (topic must agree when
 *     both sides name one);
 *   - subscribe parses the Semtrex against the shared table and REPLAYS
 *     the buffer (that replay is the only "read" Moss offers);
 *   - match is boolean; no captures come back, the whole tree is pushed;
 *   - nothing leaves the process: no network, no persistence, no author.
 *
 * `matchBy`:
 *   'id'    (faithful) — published JSON is matched by its SemanticIDs as
 *           the publishing tool numbered them in ITS OWN SemTable. Only
 *           works when every tool registered the same labels in the same
 *           order (see MOSS-ADAPTER.md, finding M1).
 *   'label' — re-resolve every node by its `label` against the shared
 *           table before matching. This is the change Moss would need.
 */
import {
  createBaseSemTable, parseSemtrex, match, treeFromJSON, STRUCTURES,
  type SemTable, type SemNode, type SemNodeJSON, type SemanticID,
} from 'ceptr-js';
import type { SemTableDefsJSON, SemTreeDataEvent, SemTreeServices } from './weave-api.js';

const SHARED_CONTEXT = 1;

interface Sub { id: string; applet: string; pattern: SemNode; topic?: string }
interface Pub { tree: SemNodeJSON; source: string; topic?: string }

export interface HostOptions { matchBy?: 'id' | 'label'; bufferSize?: number }

export class InProcessSemTreeHost {
  readonly sem: SemTable = createBaseSemTable();
  private subs = new Map<string, Sub>();
  private buffer: Pub[] = [];
  private listeners = new Map<string, Set<(e: SemTreeDataEvent) => void>>();
  private defs: SemTableDefsJSON = { symbols: [], structures: [] };
  private n = 0;
  readonly matchBy: 'id' | 'label';
  readonly bufferSize: number;

  constructor(opts: HostOptions = {}) {
    this.matchBy = opts.matchBy ?? 'label';
    this.bufferSize = opts.bufferSize ?? 1000;
  }

  /** The `weave.semTrees` object one applet sees. */
  services(appletId: string): SemTreeServices {
    return {
      registerDefinitions: async defs => this.register(defs),
      publishTree: async (tree, topic) => this.publish(appletId, tree, topic),
      subscribeByPattern: async (p, topic) => this.subscribe(appletId, p, topic),
      unsubscribe: async id => { this.subs.delete(id); },
      onSemTreeData: cb => {
        const set = this.listeners.get(appletId) ?? new Set();
        set.add(cb); this.listeners.set(appletId, set);
        return () => set.delete(cb);
      },
    };
  }

  private register(defs: SemTableDefsJSON): void {
    for (const st of defs.structures) {
      if (this.sem.structureByName(st.label)) continue;
      const parts = st.partLabels.map(l => {
        const s = this.sem.symbolByName(l);
        if (!s) throw new Error(`structure '${st.label}' references unknown symbol '${l}'`);
        return s;
      });
      this.sem.defineStructure(SHARED_CONTEXT, st.label, ...parts);
      this.defs.structures.push(st);
    }
    for (const sy of defs.symbols) {
      if (this.sem.symbolByName(sy.label)) continue;
      const struct = (STRUCTURES as Record<string, SemanticID>)[sy.structureLabel]
        ?? this.sem.structureByName(sy.structureLabel);
      if (!struct) throw new Error(`unknown structure '${sy.structureLabel}'`);
      this.sem.defineSymbol(SHARED_CONTEXT, struct, sy.label);
      this.defs.symbols.push(sy);
    }
  }

  private live(json: SemNodeJSON): SemNode {
    if (this.matchBy === 'id') return treeFromJSON(json);
    const relabel = (j: SemNodeJSON): SemNodeJSON => {
      const sid = j.label !== undefined ? this.sem.symbolByName(j.label) : undefined;
      return {
        ...j, symbol: sid ?? j.symbol,
        children: j.children?.map(relabel),
        // provenance children use fixed base ids; keep as is
      };
    };
    return treeFromJSON(relabel(json));
  }

  private publish(source: string, tree: SemNodeJSON, topic?: string): void {
    const entry: Pub = { tree, source, topic };
    this.buffer.push(entry);
    if (this.buffer.length > this.bufferSize) this.buffer.shift();
    const node = this.live(tree);
    for (const s of this.subs.values()) {
      if (topic !== undefined && s.topic !== undefined && topic !== s.topic) continue;
      if (match(s.pattern, node)) this.push(s, entry);
    }
  }

  private subscribe(applet: string, p: string, topic?: string): string {
    const id = `sub_${++this.n}`;
    const sub: Sub = { id, applet, pattern: parseSemtrex(this.sem, p), topic };
    this.subs.set(id, sub);
    for (const e of [...this.buffer]) {
      if (topic !== undefined && e.topic !== undefined && topic !== e.topic) continue;
      if (match(sub.pattern, this.live(e.tree))) this.push(sub, e);
    }
    return id;
  }

  private push(s: Sub, e: Pub): void {
    const ev: SemTreeDataEvent = {
      subscriptionId: s.id, tree: e.tree, defs: this.defs,
      sourceAppletId: e.source, topic: e.topic,
    };
    for (const cb of this.listeners.get(s.applet) ?? []) cb(ev);
  }
}
