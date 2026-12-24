/**
 * link-language.ts — the AD4M link language interface as a port.
 *
 * This is the interface a running link language exposes to its host, taken
 * verbatim from the AD4M source — no invented methods, no renamed ones:
 *
 *   - docs-src/ad4m-lang.wit `perspective-commit` (lines 229-237):
 *       `commit(diff) -> result` — the diff arrives already signed (the
 *       runtime keeps the ambient acting-agent context; the language signs
 *       language-internal records via its `agent` imports, never the links).
 *   - docs-src/ad4m-lang.wit `perspective-sync` (lines 341-369):
 *       `sync() -> perspective-diff` — new diffs since the last call; a
 *       language may instead push out-of-band through the host import
 *       `emit-perspective-diff` (the executor ignores sync()'s return —
 *       see bootstrap-languages/server-link-language/AGENTS.md).
 *       `render() -> perspective` — the whole current link set.
 *       `current-revision() -> option<string>`.
 *       `missing` is not in the wit: docs-src/language-interface-spec.md
 *       L286 marks `perspectiveSyncMissing(links)` optional — of the
 *       asked links, which are not held locally.
 *   - docs-src/ad4m-lang.wit `peers` (lines 370-390): `set-local(agents)`
 *       tells the language the local agents; `remote() -> list<string>`
 *       lists the remote agents it knows of.
 *   - docs-src/ad4m-lang.wit `telepresence` (lines 393-410): `send-signal`,
 *       `send-broadcast`, `set-online-status`, `get-online-agents`;
 *       `register-signal-callback` is the JS-side export
 *       `telepresenceRegisterSignalCallback` — the language delivers
 *       another agent's signal to the callback.
 *   - Prose: docs-src/language-interface-spec.md; the flat JS export
 *       names are the `flatExportNames` list in
 *       rust-executor/src/js_core/language_bootstrap.js (L429-473):
 *       perspectiveCommit, perspectiveSyncSync, perspectiveSyncRender,
 *       perspectiveSyncCurrentRevision, perspectiveSyncMissing,
 *       peersSetLocal, peersRemote, telepresenceSendSignal,
 *       telepresenceSendBroadcast, telepresenceRegisterSignalCallback.
 *
 * Capability detection is by export presence: a port without `onDiff`,
 * `sync` or `render` simply does not pull/push that way. A Scope over this
 * port uses `commit` for EMIT, `onDiff`/`sync`/`render` for inbound diffs,
 * and nothing else — it never asks the language to validate.
 */

// ---- wire types (ad4m-ldk/js/src/types.ts) ----

export interface LinkData {
  source: string;
  predicate?: string;
  target: string;
}

/** A link's attestation, as delivered. `key`/`signature` are opaque
 *  strings; `anchor` is the optional external reference the LDK's proof
 *  allows. `valid`/`invalid` are flags a *verifying* host may set — a
 *  scope that cannot verify must leave them untouched. */
export interface LinkProof {
  key?: string;
  signature?: string;
  anchor?: string;
  valid?: boolean;
  invalid?: boolean;
}

export interface LinkExpression {
  author: string;
  /** The WIT says u64 (millis); the bootstrap JS languages carry ISO
   *  strings. Kept opaque — it is the author's claimed time. */
  timestamp: string;
  data: LinkData;
  proof: LinkProof;
  status?: string;
}

export interface PerspectiveDiff {
  additions: LinkExpression[];
  removals: LinkExpression[];
}

/** A telepresence payload: a signed set of ad-hoc links, delivered to a
 *  DID or broadcast. The signal convention (`ad4m://signal/<tag>` with a
 *  `literal:string:` JSON body) is the adapter-ad4m one. */
export interface PerspectiveExpression {
  author: string;
  timestamp: string;
  /** Unsigned inner links — the expression envelope carries the author
   *  and (optionally) the proof. */
  data: { links: LinkData[] };
  proof?: LinkProof;
}

// ---- the port ----

export interface LinkLanguagePort {
  /** `perspective-commit.commit`: commit a diff of already-formed links. */
  commit(diff: PerspectiveDiff): Promise<unknown>;

  /** `perspective-sync.sync`: pull the diff since the last call. A
   *  language that only pushes may be absent; the return value may be
   *  null. */
  sync?(): Promise<PerspectiveDiff | null>;

  /** `perspective-sync.render`: the whole current link set (late join). */
  render?(): Promise<{ links: LinkExpression[] } | null>;

  /** `perspective-sync.current-revision`: an opaque revision string. */
  currentRevision?(): Promise<string | null> | string | null;

  /** `perspective-sync.missing`: of `links`, which are missing locally. */
  missing?(links: LinkExpression[]): Promise<LinkExpression[] | null>;

  /** The host side of `emit-perspective-diff`: a language that pushes
   *  diffs out-of-band calls the callback with each diff. Returns an
   *  unsubscribe (or nothing). */
  onDiff?(cb: (diff: PerspectiveDiff) => void): void | (() => void);

  /** `peers.set-local`: tell the language the local agents (DIDs). */
  peersSetLocal?(agents: string[]): unknown;
  /** `peers.remote`: the remote agents (DIDs) the language knows of. */
  peersRemote?(): Promise<string[]> | string[];

  /** `telepresence.send-signal` / `send-broadcast`. */
  sendSignal?(did: string, payload: PerspectiveExpression): Promise<unknown> | unknown;
  sendBroadcast?(payload: PerspectiveExpression): Promise<unknown> | unknown;
  /** A signal the language received: `recipientDid` is the local agent
   *  it was directed at (absent for a broadcast). */
  onTelepresenceSignal?(cb: (signal: PerspectiveExpression, recipientDid?: string) => void): void | (() => void);
  setOnlineStatus?(status: PerspectiveExpression): Promise<unknown> | unknown;
  getOnlineAgents?(): Promise<unknown[]> | unknown[];
}

// ---- the flat-export module shape ----

/** The JS exports a link language module makes (the `flatExportNames`
 *  the executor reads — language_bootstrap.js L429-473). An optional
 *  member absent = capability not implemented. */
export interface LinkLanguageModule {
  init?(details?: unknown): unknown;
  teardown?(): unknown;
  isPublic?(): boolean;
  interactions?(expression: unknown): unknown[];

  perspectiveCommit?(diff: PerspectiveDiff): unknown;
  perspectiveSyncSync?(): PerspectiveDiff | null | Promise<PerspectiveDiff | null>;
  perspectiveSyncRender?(): { links: LinkExpression[] } | null | Promise<{ links: LinkExpression[] } | null>;
  perspectiveSyncCurrentRevision?(): string | null;
  perspectiveSyncMissing?(links: LinkExpression[]): LinkExpression[] | null;

  peersSetLocal?(agents: string[]): unknown;
  peersRemote?(): Promise<string[]> | string[];

  telepresenceSendSignal?(did: string, payload: PerspectiveExpression): unknown;
  telepresenceSendBroadcast?(payload: PerspectiveExpression): unknown;
  telepresenceRegisterSignalCallback?(cb: (signal: PerspectiveExpression, recipientDid?: string) => void): unknown;
  telepresenceSetOnlineStatus?(status: PerspectiveExpression): unknown;
  telepresenceGetOnlineAgents?(): Promise<unknown[]> | unknown[];
}

/**
 * Wrap a flat-export language module as a LinkLanguagePort. Returns the
 * port plus the functions the host must expose to the module under the
 * `ad4m:host` import names `emitPerspectiveDiff` (how a JS link language
 * pushes a diff; see link-language.js sync()) and
 * `emitTelepresenceSignal` (how a language that has no
 * `telepresenceRegisterSignalCallback` still delivers a received signal
 * — the server link language does exactly this). Subscribers registered
 * through `onTelepresenceSignal` are also handed to
 * `telepresenceRegisterSignalCallback` when the module exports it.
 * Everything else on the module is optional; absent exports just leave
 * the corresponding port member undefined.
 */
export function portFromModule(mod: LinkLanguageModule): {
  port: LinkLanguagePort;
  emitPerspectiveDiff: (diff: PerspectiveDiff) => void;
  emitTelepresenceSignal: (payload: PerspectiveExpression, recipientDid?: string) => void;
} {
  const subs = new Set<(diff: PerspectiveDiff) => void>();
  const signalSubs = new Set<(signal: PerspectiveExpression, recipientDid?: string) => void>();
  const port: LinkLanguagePort = {
    commit: async (diff) => mod.perspectiveCommit?.(diff),
  };
  if (mod.perspectiveSyncSync !== undefined) {
    port.sync = async () => mod.perspectiveSyncSync!();
  }
  if (mod.perspectiveSyncRender !== undefined) {
    port.render = async () => mod.perspectiveSyncRender!();
  }
  if (mod.perspectiveSyncCurrentRevision !== undefined) {
    port.currentRevision = () => mod.perspectiveSyncCurrentRevision!();
  }
  if (mod.perspectiveSyncMissing !== undefined) {
    port.missing = async (links) => mod.perspectiveSyncMissing!(links);
  }
  port.onDiff = (cb) => {
    subs.add(cb);
    return () => subs.delete(cb);
  };
  if (mod.peersSetLocal !== undefined) {
    port.peersSetLocal = (agents) => mod.peersSetLocal!(agents);
  }
  if (mod.peersRemote !== undefined) {
    port.peersRemote = async () => mod.peersRemote!();
  }
  if (mod.telepresenceSendSignal !== undefined) {
    port.sendSignal = async (did, payload) => mod.telepresenceSendSignal!(did, payload);
  }
  if (mod.telepresenceSendBroadcast !== undefined) {
    port.sendBroadcast = async (payload) => mod.telepresenceSendBroadcast!(payload);
  }
  port.onTelepresenceSignal = (cb) => {
    signalSubs.add(cb);
    mod.telepresenceRegisterSignalCallback?.(cb);
    return () => signalSubs.delete(cb);
  };
  if (mod.telepresenceSetOnlineStatus !== undefined) {
    port.setOnlineStatus = async (status) => mod.telepresenceSetOnlineStatus!(status);
  }
  if (mod.telepresenceGetOnlineAgents !== undefined) {
    port.getOnlineAgents = async () => mod.telepresenceGetOnlineAgents!();
  }
  return {
    port,
    emitPerspectiveDiff: (diff) => {
      for (const cb of subs) cb(diff);
    },
    emitTelepresenceSignal: (payload, recipientDid) => {
      for (const cb of signalSubs) cb(payload, recipientDid);
    },
  };
}
