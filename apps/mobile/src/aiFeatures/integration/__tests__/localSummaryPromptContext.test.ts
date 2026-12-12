import { jsonByteLength } from '../evidenceUtils';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { APPLE_PROVIDER_ID, APPLE_PCC_PROVIDER_ID } from '@orot/provider-apple';
import {
  toolsForProvider,
  localOnlyHealthSummaryTask,
} from '../localOnlyHealthSummaryTask';

test('uses only actual private Summary tools and materially shrinks the on-device stock instructions', () => {
  const local = localOnlyHealthSummaryTask(APPLE_PROVIDER_ID);
  const pcc = localOnlyHealthSummaryTask(APPLE_PCC_PROVIDER_ID);
  expect(jsonByteLength(local.systemPrompt)).toBeLessThan(
    Math.floor(jsonByteLength(pcc.systemPrompt) * 0.65),
  );
  expect(local.systemPrompt).toContain('local-health-context');
  expect(local.systemPrompt).toContain('local-medical-documents');
  expect(local.systemPrompt).toContain('all applicable requested topics');
  expect(local.systemPrompt).toContain(
    'Stop tool checks when coverage is complete',
  );
  expect(local.systemPrompt).toContain(
    'document title and confirmed exam date',
  );
  expect(local.systemPrompt).toContain('search coverage gaps');
  expect(local.systemPrompt).not.toMatch(
    /personal-record tool|health_overview|related general concepts/,
  );
  expect(local.systemPrompt).toContain(
    'without a requested limit omit days/window',
  );
  expect(local.systemPrompt).toContain('Do not diagnose');
  expect(local.requiredToolEvidenceKinds).toEqual(['personal_record']);
  expect(local.allowBoundedExternalEvidence).toBe(false);
  expect(pcc.systemPrompt).toContain('health_overview');
});

test('only rewrites on-device tool descriptions, not scope, schema or call ports', () => {
  const health: EvidenceSearchTool = {
    id: 'local-health-context',
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    description: 'Synthetic original health tool description',
    inputSchema: { type: 'object' },
    parseInput: () => ({}),
    search: async () => ({ items: [], coverage: [], conflicts: [] }),
  };
  const document = {
    ...health,
    id: 'local-medical-documents',
    description: 'Synthetic original document tool description',
  };
  expect(
    toolsForProvider(
      { provider: { id: APPLE_PCC_PROVIDER_ID } },
      health,
      document,
    ),
  ).toEqual([health, document]);
  const local = toolsForProvider(
    { provider: { id: APPLE_PROVIDER_ID } },
    health,
    document,
  );
  for (const [index, original] of [health, document].entries()) {
    expect(local[index].description).not.toBe(original.description);
    expect({ ...local[index], description: original.description }).toEqual(
      original,
    );
    expect(local[index].inputSchema).toBe(original.inputSchema);
    expect(local[index].search).toBe(original.search);
    expect(local[index].parseInput).toBe(original.parseInput);
  }
});
