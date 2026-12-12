/**
 * runConformance — drive a Scope through the shared JSON vectors in
 * spec/vectors, using only `send` and `on`.
 *
 * Vector format is documented in spec/vectors/README.md (language-neutral
 * on purpose — a Rust implementation should run the same files).
 */

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, test, expect } from 'vitest';
import { type Tree, type Scope } from '@ad4m-spec/core';
import { matchPattern, substitute, type TreePattern } from './matcher.js';

export { matchPattern, substitute, type TreePattern } from './matcher.js';

export interface VectorStepSend {
  send: Tree;
  expect: TreePattern;
  /** Optional: send through `scope.as(agentId)` instead of the scope
   *  itself — how multi-agent steps are written. Vectors using it must
   *  require MULTI_AGENT (scopes without `as` run them as the base
   *  agent — wrong authors — so they should not claim the cap). */
  by?: string;
}

export interface VectorStepLive {
  expectLive: {
    handle: string;
    expect?: TreePattern;
    none?: boolean;
  };
}

export interface VectorStepSubscribe {
  subscribe: {
    /** The queue key later `expectLive` steps refer to. */
    key: string;
    /** The handle passed to `scope.on()` — `signal:<tag>` for signals. */
    handle: string;
    /** Optional: subscribe through `scope.as(agentId)`. */
    by?: string;
  };
}

export type VectorStep = VectorStepSend | VectorStepLive | VectorStepSubscribe;

export interface Vector {
  name: string;
  /** Informational: the agent id the suite assumes the scope belongs to. */
  agent?: string;
  /** Capability names required — checked against DESCRIBE/CAPABILITIES. */
  requires?: string[];
  steps: VectorStep[];
}

export interface ConformanceOptions {
  /** Directory of *.json vectors. Defaults to <repo>/spec/vectors. */
  vectorsDir?: string;
  /** Max wait for a live answer (ms). */
  timeoutMs?: number;
  /** Quiet period before accepting `none` (ms). */
  settleMs?: number;
  /** Run only the vectors this accepts (e.g. a home-scope suite runs
   *  just the HOME-requiring vectors). */
  only?: (vector: Vector, file: string) => boolean;
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export function runConformance(
  name: string,
  makeScope: () => Promise<Scope>,
  opts?: ConformanceOptions,
): void {
  const dir = opts?.vectorsDir
    ?? fileURLToPath(new URL('../../../spec/vectors', import.meta.url));
  const timeoutMs = opts?.timeoutMs ?? 150;
  const settleMs = opts?.settleMs ?? 30;

  const files = readdirSync(dir).filter(f => f.endsWith('.json')).sort();
  const vectors = files.map(f => ({
    file: f,
    vector: JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as Vector,
  }));

  describe(name, () => {
    for (const { file, vector } of vectors) {
      if (opts?.only !== undefined && !opts.only(vector, file)) continue;
      test(`${vector.name} (${file})`, async (ctx) => {
        const scope = await makeScope();

        if (vector.requires && vector.requires.length > 0) {
          const caps = await capabilitySet(scope);
          const missing = vector.requires.filter(r => !caps.has(r.toUpperCase()));
          if (missing.length > 0) ctx.skip(`scope lacks capabilities: ${missing.join(', ')}`);
        }

        const bindings = new Map<string, unknown>();
        const queues = new Map<string, Tree[]>();
        const subscribe = (handle: string): void => {
          if (!queues.has(handle)) {
            queues.set(handle, []);
            scope.on(handle, a => queues.get(handle)!.push(a));
          }
        };

        let stepNo = 0;
        for (const step of vector.steps) {
          stepNo++;
          if ('send' in step) {
            const signal = substitute(step.send, bindings) as Tree;
            const view = step.by !== undefined ? (scope.as?.(step.by) ?? scope) : scope;
            const answer = await view.send(signal);
            const res = matchPattern(answer, step.expect, bindings);
            for (const h of res.handles) subscribe(h.value);
            expect(
              res.ok,
              `${file} step ${stepNo}: ${res.error}\nsent:     ${JSON.stringify(signal)}\nanswer:   ${JSON.stringify(answer)}`,
            ).toBe(true);
          } else if ('subscribe' in step) {
            const s = step.subscribe;
            const view = s.by !== undefined ? (scope.as?.(s.by) ?? scope) : scope;
            if (!queues.has(s.key)) queues.set(s.key, []);
            view.on(s.handle, a => queues.get(s.key)!.push(a));
          } else if ('expectLive' in step) {
            const el = step.expectLive;
            const handle = resolveVar(el.handle, bindings);
            const queue = queues.get(handle) ?? [];
            if (el.none) {
              await sleep(settleMs);
              expect(
                queue.length,
                `${file} step ${stepNo}: expected no live answer on ${handle}, got ${JSON.stringify(queue[0])}`,
              ).toBe(0);
            } else {
              const deadline = Date.now() + timeoutMs;
              while (queue.length === 0 && Date.now() < deadline) await sleep(5);
              expect(
                queue.length,
                `${file} step ${stepNo}: expected a live answer on ${handle}, none arrived`,
              ).toBeGreaterThan(0);
              const msg = queue.shift()!;
              const res = matchPattern(msg, el.expect!, bindings);
              for (const h of res.handles) subscribe(h.value);
              expect(
                res.ok,
                `${file} step ${stepNo}: live answer mismatch: ${res.error}\nanswer:   ${JSON.stringify(msg)}`,
              ).toBe(true);
            }
          }
        }
      });
    }
  });
}

/** `$var` -> bound value, otherwise the literal string. */
function resolveVar(s: string, bindings: Map<string, unknown>): string {
  if (s.startsWith('$') && bindings.has(s.slice(1))) {
    return String(bindings.get(s.slice(1)));
  }
  return s;
}

/** Collect all descendant symbols + string values of CAPABILITIES, upper-cased. */
async function capabilitySet(scope: Scope): Promise<Set<string>> {
  const answer = await scope.send({ symbol: 'DESCRIBE' });
  const caps = new Set<string>();
  const desc = (answer.children ?? []).find(c => c.symbol === 'CAPABILITIES');
  const walk = (n: Tree): void => {
    caps.add(n.symbol.toUpperCase());
    if (typeof n.value === 'string') caps.add(n.value.toUpperCase());
    for (const c of n.children ?? []) walk(c);
  };
  if (desc) walk(desc);
  return caps;
}
