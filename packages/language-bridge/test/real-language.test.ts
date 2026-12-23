/**
 * real-language.test.ts — opt-in: the scope over the real bootstrap
 * link language, loaded unchanged.
 *
 *   LINK_LANGUAGE_PATH=/path/to/ad4m/bootstrap-languages/local/link-language.js \
 *     npx vitest run packages/language-bridge/test/real-language.test.ts
 *
 * The file imports `ad4m:host` — the bindings an AD4M executor injects
 * when it hosts the language. The test supplies them itself (storage in
 * a Map, a fixed `agentDid`, `emitPerspectiveDiff` wired into the
 * port's diff callback): the import line is replaced at load time, the
 * file on disk is never touched.
 */

import { readFileSync } from 'node:fs';
import { describe, test, expect, beforeAll } from 'vitest';
import { S, child, get } from '@ad4m-spec/core';
import {
  createLinkLanguageScope, portFromModule,
  type LinkLanguageModule, type LinkLanguagePort, type PerspectiveDiff,
} from '../src/index.js';

const LANG_PATH = process.env.LINK_LANGUAGE_PATH;

interface HostBindings {
  storage: Map<string, string>;
  emitPerspectiveDiff?: (diff: PerspectiveDiff) => void;
}

async function loadLanguage(path: string, agent: string): Promise<{
  mod: LinkLanguageModule; host: HostBindings;
}> {
  const host: HostBindings = { storage: new Map() };
  const bindings = {
    agentDid: () => agent,
    storageGet: (key: string) => host.storage.get(key),
    storagePut: (key: string, value: string) => void host.storage.set(key, value),
    emitPerspectiveDiff: (diff: PerspectiveDiff) => host.emitPerspectiveDiff?.(diff),
  };
  (globalThis as Record<string, unknown>).__ad4mHostTest = bindings;
  const src = readFileSync(path, 'utf8');
  const patched = src.replace(
    /import\s*\{[^}]*\}\s*from\s*["']ad4m:host["'];?/,
    'const { agentDid, storageGet, storagePut, emitPerspectiveDiff } = globalThis.__ad4mHostTest;',
  );
  if (patched === src) {
    throw new Error(`${path}: no 'ad4m:host' import found — not a hosted language?`);
  }
  const mod = await import(
    `data:text/javascript;charset=utf-8,${encodeURIComponent(patched)}`
  ) as LinkLanguageModule;
  return { mod, host };
}

describe.skipIf(LANG_PATH === undefined)(
  'real link language (LINK_LANGUAGE_PATH)', () => {
    let port: LinkLanguagePort;
    let mod: LinkLanguageModule;

    beforeAll(async () => {
      const loaded = await loadLanguage(LANG_PATH!, 'did:test:alice');
      mod = loaded.mod;
      const { port: p, emitPerspectiveDiff } = portFromModule(mod);
      loaded.host.emitPerspectiveDiff = emitPerspectiveDiff;
      port = p;
      await mod.init!();
    });

    test('the port maps the module', () => {
      expect(typeof port.commit).toBe('function');
      expect(typeof port.sync).toBe('function');
      expect(typeof port.render).toBe('function');
      expect(typeof port.currentRevision).toBe('function');
      // a local language carries no telepresence — capability honesty
      expect(port.sendBroadcast).toBeUndefined();
      expect(port.sendSignal).toBeUndefined();
    });

    test('scope: install, create, ask, delete round-trip', async () => {
      const scope = createLinkLanguageScope({ agent: 'did:test:alice', port });
      const shape = {
        symbol: 'SHAPE', children: [
          { symbol: 'NAME', value: 'Task' },
          {
            symbol: 'PROPERTY', children: [
              { symbol: 'NAME', value: 'title' },
              { symbol: 'TYPE', value: 'string' },
              { symbol: 'REQUIRED' }],
          }],
      };
      let r = await scope.send({ symbol: S.EMIT, children: [{ symbol: S.CREATE, children: [shape] }] } as never);
      expect(r.symbol).toBe(S.RECEIPT);

      r = await scope.send({
        symbol: S.EMIT, children: [{
          symbol: S.CREATE, children: [
            { symbol: 'SHAPE', value: 'Task' }, { symbol: 'TITLE', value: 'A' }],
        }],
      } as never);
      expect(r.symbol).toBe(S.RECEIPT);
      const id = get(r, S.ID);

      const ans = await scope.send({ symbol: S.ASK, children: [{ symbol: S.PATTERN, value: '/TASK' }] } as never);
      expect(ans.symbol).toBe(S.MATCHES);
      const inst = child(ans, S.MATCH)?.children?.find(c => c.symbol === S.INSTANCE);
      expect(inst?.value).toBe(id);
      // author/timestamp come straight off the stored link
      expect(inst?.provenance?.author).toBe('did:test:alice');
      expect(typeof inst?.provenance?.time).toBe('string');

      r = await scope.send({
        symbol: S.EMIT, children: [{
          symbol: S.DELETE, children: [{ symbol: S.INSTANCE, value: id }],
        }],
      } as never);
      expect(r.symbol).toBe(S.RECEIPT);
      const empty = await scope.send({ symbol: S.ASK, children: [{ symbol: S.PATTERN, value: '/TASK' }] } as never);
      expect(empty.children ?? []).toHaveLength(0);
    });

    test('the committed links persist in the language store', async () => {
      const rendered = await port.render!();
      expect(rendered?.links.length).toBeGreaterThan(0);
      const rev = await port.currentRevision!();
      expect(rev === null || typeof rev === 'string').toBe(true);
      // unsigned links ride proof: {} — level `unsigned`, honestly
      expect(rendered!.links.every(l => (l.proof?.signature ?? '') === '')).toBe(true);
    });
  });
