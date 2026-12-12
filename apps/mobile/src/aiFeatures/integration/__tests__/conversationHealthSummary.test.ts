import { apple } from '../featureServiceFixtures';
import { NativeModules } from 'react-native';
import { AiProviderSelectionError } from '../provider';
import { createConversationHealthSummary } from '../conversationHealthSummary';
import type { createHealthSummaryService } from '../healthSummaryService';
import type { ConversationRetentionCandidate } from '../../../ragConversation/conversationRetention';

test('keeps the summary result when conversation retention fails', async () => {
  const summary = {
    reference: {
      summaryId: 'summary',
      window: {
        fromInclusive: '2026-10-01T00:00:00Z',
        toExclusive: '2026-10-05T00:00:00Z',
        timeZone: 'UTC',
      },
    },
    analysis: {
      hypotheses: [],
      savedSummary: {
        status: 'saved' as const,
        id: 'summary',
        createdAt: '2026-10-05T00:00:00Z',
        modelName: 'Model',
      },
    },
  };
  const retry = jest.fn(async () => null);
  const service = jest.fn(async () => ({
    result: summary,
    retry,
    providerId: 'provider',
    modelId: 'model',
  })) as unknown as ReturnType<typeof createHealthSummaryService>;
  const onRetentionFailure = jest.fn();
  const onRetentionCandidate = jest.fn(
    async (_candidate: ConversationRetentionCandidate) => {
      throw new Error('write failed');
    },
  );
  const result = await createConversationHealthSummary(service)(
    { question: '내가 편집한 요청', window: summary.reference.window },
    new AbortController().signal,
    { onRetentionCandidate, onRetentionFailure },
  );
  expect(result).toMatchObject({ status: 'answer', healthSummary: summary });
  expect(onRetentionCandidate.mock.calls[0]?.[0]).toMatchObject({
    question: '내가 편집한 요청',
    healthSummary: summary.reference,
    sources: [],
    citations: [],
  });
  expect(onRetentionFailure).toHaveBeenCalledTimes(1);
});

test.each([
  ['provider_unavailable', 'provider_unavailable'],
  ['provider_internal', 'internal_error'],
  ['provider_response_malformed', 'malformed_response'],
  ['validation_failed', 'invalid_output'],
  ['consent_required', 'consent_required'],
  ['retrieval_failed', 'unavailable'],
  ['cancelled', 'cancelled'],
] as const)(
  'attributes terminal %s without carrying request text',
  async (kind, token) => {
    const failure = { status: 'failure', kind } as const;
    const service: ReturnType<typeof createHealthSummaryService> = jest.fn(
      async (_request, _signal, _observer, diagnostic) => {
        diagnostic?.admit({
          status: 'ready',
          selection: { providerId: apple.provider.id, modelId: apple.modelId },
          option: apple,
          provider: apple.provider,
          modelId: apple.modelId,
          recipient: 'on-device',
          remoteProcessing: false,
        });
        return { failure };
      },
    );
    const report = jest.fn();
    const original = NativeModules.OrotProviderDiagnostics;
    NativeModules.OrotProviderDiagnostics = { enabled: true, report };
    try {
      const result = await createConversationHealthSummary(service)(
        { question: 'SYNTHETIC PRIVATE QUESTION' },
        new AbortController().signal,
        {
          inputOrigin: 'shortcut',
          explicitHealthSummaryDiagnosticShortcut: () => true,
        },
      );
      expect(result).toEqual(failure);
      expect(service).toHaveBeenCalledTimes(1);
      expect(report.mock.calls).toEqual([
        ['health_summary', 'summary_result', token],
      ]);
    } finally {
      NativeModules.OrotProviderDiagnostics = original;
    }
  },
);

test('unverified selected service failure cannot claim the Apple-only diagnostic', async () => {
  const service = jest.fn(async () => {
    throw new AiProviderSelectionError('unavailable');
  });
  const report = jest.fn();
  const original = NativeModules.OrotProviderDiagnostics;
  NativeModules.OrotProviderDiagnostics = { enabled: true, report };
  try {
    await expect(
      createConversationHealthSummary(service)(
        { question: 'SYNTHETIC PRIVATE QUESTION' },
        new AbortController().signal,
      ),
    ).resolves.toEqual({ status: 'failure', kind: 'provider_unavailable' });
    expect(report).not.toHaveBeenCalled();
  } finally {
    NativeModules.OrotProviderDiagnostics = original;
  }
});
