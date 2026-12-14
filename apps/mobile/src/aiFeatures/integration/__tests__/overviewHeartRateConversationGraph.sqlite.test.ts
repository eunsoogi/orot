import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { NativeModules } from 'react-native';
import { prepareOverviewHeartRateFact } from '../overviewHeartRateFact';
import { readSelectedOverviewHeartRate } from '../../../routes/overview/selectedOverviewHeartRate';
import { HealthObservationSchema } from '@orot/domain';
import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { createRagConversationService } from '../ragConversationService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { actualSendRetentionFixture } from '../testSupport/actualSendRetentionFixture';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import { runRagConversationTurn } from '../../../ragConversation/service';

const mockLoadChoice = jest.fn();
jest.mock('../../../providers/selection/keychainSelectionStore', () => ({
  ...jest.requireActual('../../../providers/selection/keychainSelectionStore'),
  providerSelectionStore: {
    load: () => mockLoadChoice(),
    liveWitness: () => () => true,
  },
}));
jest.mock('../../../providers/chatGPTConsentIdentity', () => ({
  ...jest.requireActual('../../../providers/chatGPTConsentIdentity'),
  readChatGPTConsentCredential: async () => ({
    epoch: 'synthetic',
    isCurrent: () => true,
  }),
}));
const mockProtectedData = jest.fn(async () => true);
jest.mock('../../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: () => ({
    bridgeAvailable: true,
    protectedDataAvailable: mockProtectedData,
  }),
}));

// This instant belongs to October 1 in Los Angeles and October 2 in Seoul.
const at = '2026-10-02T06:55:00Z';
const asOf = new Date('2026-10-02T06:59:00Z');
const start = new Date(at);
start.setHours(0, 0, 0, 0);
const end = new Date(start);
end.setDate(end.getDate() + 1);
const scope = {
  category: 'walking_heart_rate_average' as const,
  fromInclusive: start.toISOString(),
  toExclusive: end.toISOString(),
  view: 'overview_heart_rate',
};
const metric = HealthObservationSchema.parse({
  id: 'healthkit:walkingHeartRateAverage:private-fixture',
  effectiveAt: at,
  recordedAt: at,
  ingestedAt: at,
  provenance: {
    origin: 'imported',
    sourceRecordIds: ['private-fixture'],
    source: { system: 'healthkit', sourceIdentifier: 'synthetic-sensor' },
  },
  reviewState: { status: 'unreviewed' },
  observationKind: 'measurement',
  concept: scope.category,
  value: { kind: 'quantity', amount: 137, unit: 'count/min' },
});

function reply(
  answerKind: 'conversation' | 'grounded',
  answer: string,
  citations?: readonly string[],
) {
  return providerSuccess({
    text: JSON.stringify({
      type: 'result',
      value: { answerKind, answer },
      citations,
    }),
    toolCalls: [],
    finishReason: 'complete' as const,
  });
}

const groundedAnswer = '합성 걷기 평균 심박수는 137 BPM이에요.';

test.each(['approved', 'deleted', 'cancelled'] as const)(
  'Overview source registered in public conversation remains current through synthesis (%s)',
  async mode => {
    const { f, data } = await actualSendRetentionFixture('one');
    const database = guardedNativeDatabase(f.database);
    const local = createLocalEvidenceData(database);
    const operation = new AbortController();
    const originalFingerprint = NativeModules.OrotConsentFingerprint;
    NativeModules.OrotConsentFingerprint = {
      sha256: async (value: string) =>
        require('node:crypto').createHash('sha256').update(value).digest('hex'),
    };
    const registry = new LocalEvidenceReferenceRegistry();
    const fake = publicEvidenceFixture();
    mockLoadChoice.mockResolvedValue(fake.selected.selection);
    mockProtectedData.mockResolvedValue(true);
    const readOverview = jest.fn(
      (signal: AbortSignal, current: () => boolean) =>
        prepareOverviewHeartRateFact({
          asOf,
          signal,
          owner: { current, protectedDataAvailable: mockProtectedData },
          read: (now, demand) =>
            readSelectedOverviewHeartRate(
              database,
              now,
              demand,
              scope.category,
            ),
        }),
    );
    Object.assign(data, {
      readHealthContext: local.readHealthContext,
      acquireHeartRateSourceEpoch: local.acquireHeartRateSourceEpoch,
      readOverviewHeartRateSource: readOverview,
    });
    let following = false;
    let observedBatch = false;
    const generate = jest.fn(async (request: LanguageModelRequest) => {
      const serialized = JSON.stringify(request);
      if (following) {
        expect(serialized).not.toContain('selected_sensor_daily_mean');
        expect(serialized).not.toContain(groundedAnswer);
        return reply('conversation', '다시 확인해 주세요.', []);
      }
      if (!serialized.includes('selected_sensor_daily_mean')) {
        return providerSuccess({
          text: '',
          toolCalls: [
            {
              id: 'overview-proposal',
              name: 'local-typed-heart-rate',
              arguments: scope,
            },
          ],
          finishReason: 'tool_calls' as const,
        });
      }
      expect(observedBatch).toBe(false);
      observedBatch = true;
      expect(serialized).toContain('137');
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const date = new Map([
        ['America/Los_Angeles', '2026-10-01'],
        ['Asia/Seoul', '2026-10-02'],
      ]).get(zone);
      if (date)
        expect(
          serialized.match(/selected_sensor_daily_mean.{0,70}/)?.[0],
        ).toContain(date);
      expect(serialized).not.toContain('private-fixture');
      const receipt = request.messages.find(message => message.role === 'tool');
      const citations = (
        receipt?.result as { evidenceIds?: string[] } | undefined
      )?.evidenceIds;
      expect(citations).toHaveLength(1);
      // The provider has already received the registered batch. A late reply still
      // must pass the terminal source fence before the app can publish or retain it.
      if (mode === 'deleted') {
        await database.execute('DELETE FROM health_observations WHERE id = ?', [
          metric.id,
        ]);
      } else if (mode === 'cancelled') {
        operation.abort();
      }
      return reply('grounded', groundedAnswer, citations);
    });
    const provider = {
      ...fake.selected.provider,
      searchPublicWeb: undefined,
      generate,
      capabilities: {
        ...fake.selected.provider.capabilities,
        toolCalling: true,
        streaming: false,
        structuredOutput: false,
      },
    };
    const send = createRagConversationService({
      consent: fake.consent,
      queryConsent: { authorize: async () => 'denied' },
      externalEvidence: { search: jest.fn() },
      loadLocalData: async () => data,
      selectedAi: async () => ({
        ...fake.selected,
        provider,
        option: { ...fake.selected.option, provider },
      }),
      registry,
      ragRunner: runRagConversationTurn,
    });
    try {
      await f.repository.put('health_observation', metric);
      const confirm = jest.fn(async () => true);
      const retain = jest.fn<Promise<void>, []>().mockResolvedValue(undefined);
      const retentionFailed = jest.fn();
      const sessionVersion = (await f.storage.activeSessionVersion('session'))!;
      const observer: NonNullable<Parameters<typeof send>[3]> = {
        inputOrigin: 'composer',
        suppressContextualOpening: true,
        confirmTypedHeartRate: confirm,
        retentionSession: { id: 'session', version: sessionVersion },
        onRetentionCandidate: retain,
        onRetentionFailure: retentionFailed,
      };
      const question = 'Overview의 걷기 평균 심박수를 알려 주세요.';
      const result = await send(question, [], operation.signal, observer);
      expect(observedBatch).toBe(true);
      expect(confirm).toHaveBeenCalledTimes(1);
      if (mode === 'approved') {
        expect(result).toMatchObject({
          status: 'answer',
          answer: expect.stringContaining(groundedAnswer),
        });
        expect(retain).toHaveBeenCalledTimes(1);
        expect(retentionFailed).not.toHaveBeenCalled();
        return;
      }
      expect(result).toMatchObject({
        status: 'failure',
        kind: mode === 'deleted' ? 'stale_evidence' : 'cancelled',
      });
      expect(JSON.stringify(result)).not.toContain(groundedAnswer);
      expect(retain).not.toHaveBeenCalled();
      following = true;
      const next = await send(
        '방금 확인한 값을 다시 알려 주세요.',
        [],
        new AbortController().signal,
        observer,
      );
      expect(next.status).toBe('answer');
      expect(JSON.stringify(next)).not.toContain(groundedAnswer);
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(readOverview).toHaveBeenCalledTimes(1);
    } finally {
      NativeModules.OrotConsentFingerprint = originalFingerprint;
      f.close();
    }
  },
);
