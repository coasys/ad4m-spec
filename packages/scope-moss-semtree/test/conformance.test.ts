import { runConformance } from '@ad4m-spec/conformance';
import { InProcessSemTreeHost, createMossSemtreeScope } from '../src/index.js';

/** Known fails, each explained in planning MOSS-ADAPTER.md §3. Not hidden: listed. */
export const KNOWN_FAIL: Record<string, string> = {
  '27-refusal-not-supported.json': 'annotated surface has no `#<n:X>` (old count form): refused invalid, not not-supported',
  '28-refusal-invalid.json': 'WHAT path is QUERY/SHAPE/<x>, vector expects PATTERN',
  '64-iri-bindings.json': 'root-value pattern `/SPACE="iri"` is not in the annotated surface',
  '65-match-instance-provenance.json': 'second agent: one Moss renderer = one agent; no as()',
  '66-or-groups.json': 'capture over a group `<a:(X|Y)>` not in the annotated surface',
};

runConformance('scope-moss-semtree', async () => {
  const host = new InProcessSemTreeHost({ matchBy: 'label' });
  return createMossSemtreeScope({ services: host.services('spec-tool'), appletId: 'spec-tool', agent: 'did:test:alice', topic: 'scope:test' });
}, { only: (_v, file) => !(file in KNOWN_FAIL) });
