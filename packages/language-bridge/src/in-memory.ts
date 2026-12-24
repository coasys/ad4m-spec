/**
 * in-memory.ts — `InMemoryLinkLanguage` + `LinkLanguageRoom`: a link
 * language in memory, for tests and as the reference shape of the port.
 *
 * One `room` is the shared store every language instance on it syncs
 * through — the in-memory stand-in for what a networked link language
 * does (perspective-sync). A commit lands in the room and is pushed to
 * the OTHER instances' `emitPerspectiveDiff` — the committer is not
 * echoed (the committing executor already holds those links, the way
 * the real languages do it).
 *
 * The module implements the flat-export shape (`LinkLanguageModule`),
 * not the port directly — tests then also exercise `portFromModule`.
 */

import type {
  LinkExpression, PerspectiveDiff, PerspectiveExpression, LinkLanguageModule,
} from './link-language.js';
import { linkKey } from './pool.js';

export class LinkLanguageRoom {
  /** linkKey -> link: the room's whole current set. */
  readonly links = new Map<string, LinkExpression>();
  revision = 0;
  private readonly modules = new Set<InMemoryLinkLanguage>();

  register(mod: InMemoryLinkLanguage): void {
    this.modules.add(mod);
  }

  unregister(mod: InMemoryLinkLanguage): void {
    this.modules.delete(mod);
  }

  /** A module's committed diff: store it, then push it to every other
   *  module's emitPerspectiveDiff (never back to the committer). */
  commit(diff: PerspectiveDiff, from: InMemoryLinkLanguage): void {
    for (const l of diff.additions) this.links.set(linkKey(l), l);
    for (const l of diff.removals) this.links.delete(linkKey(l));
    this.revision++;
    for (const m of this.modules) {
      if (m !== from) m.emitPerspectiveDiff?.(diff);
    }
  }

  /** Which DIDs other modules host — `peers.remote` reads this. */
  remoteAgents(of: InMemoryLinkLanguage): string[] {
    const out: string[] = [];
    for (const m of this.modules) {
      if (m === of) continue;
      for (const a of m.localAgents) out.push(a);
    }
    return out;
  }

  /** Telepresence delivery, routed by DID: a directed signal goes to
   *  modules hosting that DID, a broadcast to every module hosting an
   *  agent other than the sender. (One module may host several agents —
   *  the scope routes the payload among them.) */
  deliverSignal(expr: PerspectiveExpression, senderDid: string, to?: string): void {
    for (const m of this.modules) {
      const hosts = [...m.localAgents].some(a => a !== senderDid && (to === undefined || a === to));
      if (!hosts) continue;
      m.signalCallback?.(expr, to);
    }
  }
}

/**
 * A link language instance on a room — the flat-export module shape
 * (defineLanguage.ts's names). Diffs are pushed out-of-band through the
 * host's `emitPerspectiveDiff` (set via `setEmitter`, as `ad4m:host`
 * would supply it); `sync()` returns nothing the executor would use.
 */
export class InMemoryLinkLanguage implements LinkLanguageModule {
  readonly agent: string;
  readonly room: LinkLanguageRoom;
  /** DIDs this instance hosts — set by `peersSetLocal`. */
  readonly localAgents = new Set<string>();
  emitPerspectiveDiff?: (diff: PerspectiveDiff) => void;
  signalCallback?: (signal: PerspectiveExpression, recipientDid?: string) => void;

  constructor(room: LinkLanguageRoom, agent: string) {
    this.room = room;
    this.agent = agent;
  }

  /** The `ad4m:host` wiring the runtime would do — gives the module the
   *  host-side `emitPerspectiveDiff` channel. */
  setEmitter(emit: (diff: PerspectiveDiff) => void): void {
    this.emitPerspectiveDiff = emit;
  }

  init(): void {
    this.room.register(this);
  }

  teardown(): void {
    this.room.unregister(this);
  }

  perspectiveCommit(diff: PerspectiveDiff): void {
    this.room.commit(diff, this);
  }

  /** Pull interface — this language pushes instead; returns null the
   *  way the real push-only languages do. */
  perspectiveSyncSync(): null {
    return null;
  }

  perspectiveSyncRender(): { links: LinkExpression[] } {
    return { links: [...this.room.links.values()] };
  }

  perspectiveSyncCurrentRevision(): string {
    return String(this.room.revision);
  }

  perspectiveSyncMissing(links: LinkExpression[]): LinkExpression[] {
    return links.filter(l => !this.room.links.has(linkKey(l)));
  }

  peersSetLocal(agents: string[]): void {
    for (const a of agents) this.localAgents.add(a);
    this.room.register(this);
  }

  peersRemote(): string[] {
    return this.room.remoteAgents(this);
  }

  telepresenceSendSignal(did: string, payload: PerspectiveExpression): void {
    this.room.deliverSignal(payload, payload.author, did);
  }

  telepresenceSendBroadcast(payload: PerspectiveExpression): void {
    this.room.deliverSignal(payload, payload.author);
  }

  telepresenceRegisterSignalCallback(cb: (signal: PerspectiveExpression, recipientDid?: string) => void): void {
    this.signalCallback = cb;
  }

  telepresenceGetOnlineAgents(): string[] {
    return this.room.remoteAgents(this);
  }
}
