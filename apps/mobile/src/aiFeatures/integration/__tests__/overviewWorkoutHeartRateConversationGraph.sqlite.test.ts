import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { NativeModules } from 'react-native';
import {
  resultFor,
  setup,
} from '../../../routes/overview/testSupport/overviewWorkoutCardHarness';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../../storage/secureDatabase';
import { overviewWorkoutReadWindow } from '../../../routes/overview/overviewWorkoutSnapshotRecovery';
import { createProtectedOverviewWorkoutHeartRateSource } from '../protectedOverviewWorkoutHeartRateSource';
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
jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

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

const groundedAnswer = '합성 운동 중 평균 심박수는 120 BPM이에요.';

test.each(['approved', 'deleted', 'cancelled'] as const)(
  'Overview workout data registered for synthesis cannot leak into a later turn (%s)',
  async mode => {
    const { f, data } = await actualSendRetentionFixture('one');
    const lane = await setup();
    const database = await openLocalAgentMemoryDatabase();
    const local = createLocalEvidenceData(database);
    const operation = new AbortController();
    const originalFingerprint = NativeModules.OrotConsentFingerprint;
    const originalBridge = NativeModules.ConversationExecutionModule;
    NativeModules.OrotConsentFingerprint = {
      sha256: async (value: string) =>
        require('node:crypto').createHash('sha256').update(value).digest('hex'),
    };
    NativeModules.ConversationExecutionModule = {
      encounterProtectedDataGeneration: async () => '00000000-0000-0000-0000-000000000001',
    };
    const registry = new LocalEvidenceReferenceRegistry();
    const fake = publicEvidenceFixture();
    mockLoadChoice.mockResolvedValue(fake.selected.selection);
    const { period } = overviewWorkoutReadWindow();
    const scope = {
      category: 'workout_heart_rate',
      fromInclusive: period.fromInclusive,
      toExclusive: new Date(Date.parse(period.toExclusive) + 60_000).toISOString(),
      view: 'overview_heart_rate',
    };
    lane.queryWorkoutPeriodHeartRate.mockImplementation(async req => resultFor(req));
    const readOverview = jest.fn(
      createProtectedOverviewWorkoutHeartRateSource(database, isCurrentLocalAgentMemoryDatabase),
    );
    Object.assign(data, {
      readHealthContext: local.readHealthContext,
      acquireHeartRateSourceEpoch: local.acquireHeartRateSourceEpoch,
      readOverviewWorkoutHeartRateSource: readOverview,
    });
    let following = false;
    let observedBatch = false;
    const generate = jest.fn(async (request: LanguageModelRequest) => {
      const serialized = JSON.stringify(request);
      if (following) {
        expect(serialized).not.toContain('overview_workout_heart_rate: {');
        expect(serialized).not.toContain(groundedAnswer);
        if (mode === 'approved')
          return providerSuccess({
            text: '',
            toolCalls: [
              { id: 'followup-proposal', name: 'local-typed-heart-rate', arguments: scope },
            ],
            finishReason: 'tool_calls' as const,
          });
        return reply('conversation', '다시 확인해 주세요.', []);
      }
      if (!serialized.includes('overview_workout_heart_rate: {')) {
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
      expect(serialized).toContain('120');
      expect(serialized).not.toContain(lane.first.id);
      const receipt = request.messages.find(message => message.role === 'tool');
      const citations = (
        receipt?.result as { evidenceIds?: string[] } | undefined
      )?.evidenceIds;
      expect(citations).toHaveLength(1);
      // The provider has already received the registered batch. A late reply still
      // must pass the terminal source fence before the app can publish or retain it.
      if (mode === 'deleted') {
        await database.execute('DELETE FROM health_observations WHERE id = ?', [
          lane.first.id,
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
      const confirm = jest.fn(async () => !following);
      const sessionVersion = (await f.storage.activeSessionVersion('session'))!;
      type Candidate = Parameters<
        NonNullable<NonNullable<Parameters<typeof send>[3]>['onRetentionCandidate']>
      >[0];
      const retain = jest.fn(async (candidate: Candidate) => {
        const meta = {
          id: 'retained-workout-turn',
          sessionId: 'session',
          createdAt: '2026-11-25T00:00:00.000Z',
          question: candidate.question,
        };
        await f.storage.startRequest({ ...meta, sessionVersion });
        await f.storage.append({
          ...meta,
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          status: 'complete',
          answer: candidate.answer,
          sources: candidate.sources,
          citations: candidate.citations,
        });
      });
      const retentionFailed = jest.fn();
      const observer: NonNullable<Parameters<typeof send>[3]> = {
        inputOrigin: 'composer',
        suppressContextualOpening: true,
        confirmTypedHeartRate: confirm,
        retentionSession: { id: 'session', version: sessionVersion },
        onRetentionCandidate: retain,
        onRetentionFailure: retentionFailed,
      };
      const question = 'Overview의 운동 중 평균 심박수를 알려 주세요.';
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
      } else {
        expect(result).toMatchObject({
          status: 'failure',
          kind: mode === 'deleted' ? 'stale_evidence' : 'cancelled',
        });
        expect(JSON.stringify(result)).not.toContain(groundedAnswer);
        expect(retain).not.toHaveBeenCalled();
      }
      following = true;
      const followUp = '방금 확인한 값을 다시 알려 주세요.';
      const next = await send(followUp, [], new AbortController().signal, observer);
      expect(next).toMatchObject(
        mode === 'approved'
          ? { status: 'failure', kind: 'consent_required' }
          : { status: 'answer' },
      );
      expect(JSON.stringify(next)).not.toContain(groundedAnswer);
      expect(confirm).toHaveBeenCalledTimes(mode === 'approved' ? 2 : 1);
      expect(readOverview).toHaveBeenCalledTimes(1);
    } finally {
      NativeModules.OrotConsentFingerprint = originalFingerprint;
      NativeModules.ConversationExecutionModule = originalBridge;
      lane.close();
      f.close();
    }
  },
);
