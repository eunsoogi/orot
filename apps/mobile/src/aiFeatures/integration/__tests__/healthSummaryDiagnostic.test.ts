import { NativeModules } from 'react-native';
import { APPLE_PCC_PROVIDER_ID, APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { APPLE_PCC_MODEL_ID } from '../../../providers/selection/privateCloudCompute';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { apple } from '../featureServiceFixtures';
import { createHealthSummaryDiagnostic } from '../healthSummaryDiagnostic';
import { localOnlyHealthSummaryTask } from '../localOnlyHealthSummaryTask';

const selection = { providerId: apple.provider.id, modelId: apple.modelId };
const local = {
  status: 'ready' as const,
  provider: apple.provider,
  modelId: apple.modelId,
  selection,
  option: apple,
  recipient: 'on-device',
  remoteProcessing: false,
};
const remoteProvider = { ...local.provider, id: 'chatgpt-plan' };
const remote = {
  ...local,
  provider: remoteProvider,
  modelId: 'plan-model',
  selection: { providerId: remoteProvider.id, modelId: 'plan-model' },
  option: {
    ...local.option,
    provider: remoteProvider,
    modelId: 'plan-model',
    privacyBoundary: 'selected-context-remote' as const,
  },
  remoteProcessing: true,
};
const explicit: RagConversationObserver = {
  inputOrigin: 'shortcut',
  explicitHealthSummaryDiagnosticShortcut: () => true,
  expectedConversationModel: selection,
};

test.each([
  ['model-proposed', { inputOrigin: 'composer' }, local, true],
  [
    'remote-selected',
    { ...explicit, expectedConversationModel: remote.selection },
    remote,
    true,
  ],
  ['disabled', explicit, local, false],
  [
    'mismatch',
    {
      ...explicit,
      expectedConversationModel: { ...selection, modelId: 'retired-model' },
    },
    local,
    true,
  ],
] as const)(
  'denies %s without replacing baseline diagnostic attribution',
  (_label, observer, selected, enabled) => {
    const initial = NativeModules.OrotProviderDiagnostics;
    const report = jest.fn();
    NativeModules.OrotProviderDiagnostics = { enabled, report };
    try {
      const diagnostic = createHealthSummaryDiagnostic(observer);
      expect(diagnostic.admit(selected)).toBe('disease');
      diagnostic.report('summary_result', 'completed');
      expect(report).not.toHaveBeenCalled();
    } finally {
      NativeModules.OrotProviderDiagnostics = initial;
    }
  },
);

test('admits only the matched existing explicit Apple local or PCC selection', () => {
  const initial = NativeModules.OrotProviderDiagnostics;
  const report = jest.fn();
  NativeModules.OrotProviderDiagnostics = { enabled: true, report };
  const pcc = {
    ...local,
    provider: { ...local.provider, id: APPLE_PCC_PROVIDER_ID },
    modelId: APPLE_PCC_MODEL_ID,
    remoteProcessing: true,
  };
  const value = {
    ...pcc,
    selection: { providerId: pcc.provider.id, modelId: pcc.modelId },
    option: {
      ...local.option,
      provider: pcc.provider,
      modelId: pcc.modelId,
      privacyBoundary: 'selected-context-remote' as const,
    },
  };
  try {
    for (const selected of [local, value]) {
      const diagnostic = createHealthSummaryDiagnostic({
        ...explicit,
        expectedConversationModel: selected.selection,
      });
      expect(diagnostic.admit(selected)).toBe('health_summary');
      diagnostic.report('summary_result', 'completed');
    }
    expect(report.mock.calls).toEqual(
      Array.from({ length: 2 }, () => [
        'health_summary',
        'summary_result',
        'completed',
      ]),
    );
  } finally {
    NativeModules.OrotProviderDiagnostics = initial;
  }
});

test('attributes task_summary validation diagnostics to health_summary when explicit diagnostic scope is active', () => {
  const initial = NativeModules.OrotProviderDiagnostics;
  const report = jest.fn();
  NativeModules.OrotProviderDiagnostics = { enabled: true, report };
  try {
    const task = localOnlyHealthSummaryTask(
      APPLE_PROVIDER_ID,
      undefined,
      () => 'health_summary',
    );
    const input = {
      request: '건강 기록 요약',
      evidence: {
        items: [
          {
            sourceKind: 'personal_record' as const,
            sourceId: 'hc-1',
            sourceRevision: 'rev-1',
            evidenceId: 'hc-1',
            evidenceRevision: 'rev-1',
            locator: { kind: 'health_context_period' },
            reviewState: 'unreviewed' as const,
            content:
              'health_context: ' +
              JSON.stringify({
                topic: 'measurements',
                calendarDays: 7,
                quantities: [
                  {
                    concept: 'heart_rate',
                    unit: 'count/min',
                    sensorSeries: 1,
                    meanOfRecordedDailyMeans: 72,
                    recordedDays: 5,
                    sampleCount: 10,
                  },
                ],
              }),
            effectiveTime: '2026-12-01T00:00:00Z',
          },
        ],
        coverage: [],
        conflicts: [],
      },
    };
    expect(task.validateResult({ recordSummaries: {} }, input).status).toBe(
      'invalid',
    );
    expect(
      task.validateResult(
        {
          recordSummaries: { 'hc-1': { q0: 'mean' } },
          coverageNotes: ['unsupported_note'],
        },
        input,
      ).status,
    ).toBe('invalid');
    expect(report.mock.calls).toEqual([
      ['health_summary', 'validation', 'task_summary_fields'],
      ['health_summary', 'validation', 'task_summary_coverage'],
    ]);
  } finally {
    NativeModules.OrotProviderDiagnostics = initial;
  }
});
