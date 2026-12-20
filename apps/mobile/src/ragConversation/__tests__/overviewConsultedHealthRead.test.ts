import type { AllowedEvidenceScope } from '@orot/agent-runtime';
import { createHealthContextTool } from '../../conversationTools/healthContextTool';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { window } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { overviewConsultedReadDenialObserver } from '../overviewConsultedReadDiagnostics';
import { bindOverviewConsultedHealthRead } from '../overviewConsultedHealthRead';
import { installNativeModule } from '../../../test-support/installNativeModule';

function bind(allowedScope: AllowedEvidenceScope) {
  const tool = createHealthContextTool(
    jest.fn(),
    new LocalEvidenceReferenceRegistry(),
    'rag',
  );
  const input = {
    tools: [tool],
    execution: {
      allowedScope,
      operationRunId: 'synthetic',
      providerId: 'synthetic',
      modelId: 'synthetic',
      recipient: 'local',
      remoteProcessing: false,
      budget: {
        maxModelCalls: 8,
        maxToolCalls: 4,
        maxResearchCycles: 1,
        maxPayloadBytes: 16_384,
        maxOutputTokens: 1024,
        maxEvidenceItems: 8,
        timeoutMs: null,
      },
    },
  };
  return { tool, next: bindOverviewConsultedHealthRead(input)?.[0] };
}

test('an app-owned broad read accepts and re-parses only the original topics and detail', () => {
  const { tool, next } = bind({ sourceKinds: ['personal_record'] });
  expect(next).toBeDefined();
  expect(Object.keys(next!.inputSchema.properties ?? {})).toEqual([
    'topics',
    'detail',
  ]);
  const chosen = { topics: ['measurements'], detail: 'summary' };
  expect(next!.parseInput(chosen)).toEqual(chosen);
  expect(next!.parseInput(next!.parseInput({}))).toEqual(tool.parseInput({}));
  for (const extra of [
    { window },
    { days: 7 },
    { numeric: 'other' },
    { unknown: true },
  ])
    expect(next!.parseInput({ ...chosen, ...extra })).toBeUndefined();
  expect(tool.parseInput({ ...chosen, window })).toMatchObject({ window });
});

test.each<AllowedEvidenceScope>([
  { sourceKinds: ['reviewed_memory'] },
  { sourceKinds: ['personal_record'], sourceIds: ['synthetic'] },
  { sourceKinds: ['personal_record'], timeRange: window },
])(
  'no fixed-Overview transform narrows or replaces an explicit source or time scope: %j',
  scope => {
    expect(bind(scope).next).toBeUndefined();
  },
);

test('only opted-in fixed diagnostic codes cross the bridge', () => {
  const report = jest.fn();
  const revert = installNativeModule('OrotProviderDiagnostics', {
    enabled: true,
    report,
  });
  try {
    const earlier = jest.fn();
    const observe = overviewConsultedReadDenialObserver({
      onNativeToolDenial: earlier,
    });
    observe?.('arguments_rejected');
    observe?.('synthetic secret' as never);
    expect(report.mock.calls).toEqual([
      ['disease', 'validation', 'disease_read_arguments_rejected'],
    ]);
    expect(earlier).toHaveBeenCalledWith('arguments_rejected');
  } finally {
    revert();
  }
});
