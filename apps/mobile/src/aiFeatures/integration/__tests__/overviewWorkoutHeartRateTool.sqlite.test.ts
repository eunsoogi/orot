import { NativeModules } from 'react-native';
import { overviewWorkoutReadWindow } from '../../../routes/overview/overviewWorkoutSnapshotRecovery';
import {
  one,
  resultFor,
  setup,
} from '../../../routes/overview/testSupport/overviewWorkoutCardHarness';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../../storage/secureDatabase';
import { acquireIndependentReadEpoch } from '../../../storage/protectedReadEpoch';
import { createConversationHeartRateTool } from '../conversationHeartRateTool';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createProtectedOverviewWorkoutHeartRateSource } from '../protectedOverviewWorkoutHeartRateSource';
import { guardTypedHeartRateProvider } from '../typedHeartRateProviderGuard';
import { apple } from '../featureServiceFixtures';
import {
  providerSuccess,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import {
  createTypedHeartRateDispatch,
  hasTypedHeartRateSource,
} from '../typedHeartRateReusePolicy';
import { revalidateWithLocalDeletionGuard } from '../deletionAwareEvidence';

jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test.each([
  'approved',
  'approved-narrow-period',
  'denied',
  'healthkit-revoked',
  'device-locked',
  'source-replaced',
  'generation-during-recipient-recheck',
] as const)(
  'the registered Overview workout evidence admits provider dispatch only while current (%s)',
  async scenario => {
    const approved = scenario !== 'denied';
    const narrow = scenario === 'approved-narrow-period';
    const lane = await setup();
    const before = NativeModules.OrotConsentFingerprint;
    NativeModules.OrotConsentFingerprint = {
      sha256: async (value: string) =>
        require('node:crypto').createHash('sha256').update(value).digest('hex'),
    };
    const originalBridge = NativeModules.ConversationExecutionModule;
    let deviceUnlocked = true;
    let nativeAuthorized = true;
    let generation = '00000000-0000-0000-0000-000000000001';
    let dispatching = false;
    NativeModules.ConversationExecutionModule = {
      encounterProtectedDataGeneration: async () =>
        deviceUnlocked ? generation : null,
    };
    const { period } = overviewWorkoutReadWindow();
    const abort = new AbortController();
    const operationRunId = 'overview-workout-test';
    const registry = new LocalEvidenceReferenceRegistry();
    const dispatch = createTypedHeartRateDispatch();
    const confirm = jest.fn(async () => approved);
    const generic = jest.fn(async () => {
      throw new Error('Unexpected generic heart rate read.');
    });
    const workoutStart = Date.parse(lane.first.effectiveAt);
    let revision = 'v1:' + 'a'.repeat(64);
    lane.queryWorkoutPeriodHeartRate.mockImplementation(async request =>
      nativeAuthorized
        ? {
            ...resultFor(request),
            membershipRevision: revision,
            // This bridge fixture supplies an already aggregated value.
            ...(narrow
              ? {
                  minimum: 90,
                  maximum: 122,
                  sampleCount: 3,
                  mean: 302 / 3,
                  firstSampleAtMs: workoutStart + 10_000,
                  lastSampleAtMs: workoutStart + 50_000,
                }
              : {}),
          }
        : {
            ...resultFor(request),
            status: 'unavailable',
            workoutCohortPolicy: 'exact-visible-native-cohort',
          },
    );
    try {
      const database = await openLocalAgentMemoryDatabase();
      const tool = createConversationHeartRateTool({
        read: generic,
        readOverviewWorkoutHeartRate:
          createProtectedOverviewWorkoutHeartRateSource(
            database,
            isCurrentLocalAgentMemoryDatabase,
          ),
        protectedDataAvailable: async () => deviceUnlocked,
        acquireSourceEpoch: () => acquireIndependentReadEpoch(database),
        registry,
        owner: { operationRunId, signal: abort.signal },
        observer: { confirmTypedHeartRate: confirm },
        dispatch,
        model: {
          current: () => true,
          recheck: async () => {
            if (
              dispatching &&
              scenario === 'generation-during-recipient-recheck'
            ) {
              await Promise.resolve();
              generation = '00000000-0000-0000-0000-000000000002';
            }
            return true;
          },
          details: {
            providerId: 'synthetic',
            modelId: 'fixture',
            modelName: 'Fixture',
            recipient: 'This device',
            remoteProcessing: false,
          },
        },
      });
      const approvedPeriod = narrow
        ? {
            fromInclusive: new Date(workoutStart - 15 * 60_000).toISOString(),
            toExclusive: new Date(workoutStart + 15 * 60_000).toISOString(),
          }
        : {
            ...period,
            toExclusive: new Date(
              Date.parse(period.toExclusive) + 60_000,
            ).toISOString(),
          };
      const proposed = { category: 'workout_heart_rate', ...approvedPeriod };
      expect(tool.parseInput(proposed)).toBeUndefined();
      const input = tool.parseInput({
        ...proposed,
        view: 'overview_heart_rate',
      });
      if (!input) throw new Error('Missing approved Overview workout scope.');
      const result = await tool.search({
        operationRunId,
        operationKey: 'workout-overview',
        input,
        signal: abort.signal,
        allowedScope: { sourceKinds: ['personal_record'] },
        resultLimit: 1,
        maxPayloadBytes: 4096,
      });
      expect(confirm).toHaveBeenCalledWith(
        { ...proposed, view: 'overview_heart_rate' },
        expect.anything(),
        abort.signal,
      );
      expect(generic).not.toHaveBeenCalled();
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      if (!approved) {
        expect(result).toEqual({ status: 'consent_required' });
        expect(lane.queryWorkoutPeriodHeartRate).not.toHaveBeenCalled();
        expect(registry.snapshot().entries).toEqual([]);
        return;
      }
      if (!('items' in result)) throw new Error('Missing workout evidence.');
      expect(result.items).toHaveLength(1);
      const expectedFact = {
        category: 'workout_heart_rate',
        ...approvedPeriod,
        meanBpm: narrow ? 100 : 120,
      };
      expect(result.items[0]?.content).toBe(
        'overview_workout_heart_rate: ' + JSON.stringify(expectedFact),
      );
      expect(JSON.stringify(result)).not.toContain(one.toLowerCase());
      expect(hasTypedHeartRateSource(result.items, registry)).toBe(true);
      const reprove = () =>
        revalidateWithLocalDeletionGuard(
          result.items,
          abort.signal,
          registry.revalidateEvidence.bind(registry),
          registry.resolve.bind(registry),
        );
      await expect(reprove()).resolves.toBe(true);
      const nativeReadsBeforeDispatch =
        lane.queryWorkoutPeriodHeartRate.mock.calls.length;
      // The tool already registered evidence. Change only the native boundary
      // before dispatch, preserving the same mean for the membership replacement.
      if (scenario === 'healthkit-revoked') nativeAuthorized = false;
      if (scenario === 'device-locked') deviceUnlocked = false;
      if (scenario === 'source-replaced') revision = 'v1:' + 'b'.repeat(64);
      const generate = jest.fn(async () =>
        providerSuccess<LanguageModelResponse>({
          text: 'fixture',
          finishReason: 'complete',
          toolCalls: [],
        }),
      );
      const guarded = guardTypedHeartRateProvider(
        { ...apple.provider, generate },
        dispatch,
      );
      const request: LanguageModelRequest = {
        messages: [{ role: 'user', content: result.items[0]!.content }],
      };
      dispatching = true;
      const dispatched = await guarded.generate(request, {
        signal: abort.signal,
      });
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(
        nativeReadsBeforeDispatch + (scenario === 'device-locked' ? 0 : 1),
      );
      if (narrow) {
        // The tool, local reproof and dispatch check must use the same approved bounds
        // and leave the older workout out of the native cohort.
        const calls = lane.queryWorkoutPeriodHeartRate.mock.calls;
        expect(calls.length).toBeGreaterThan(1);
        for (const [request] of calls) {
          expect(request).toMatchObject({
            ...approvedPeriod,
            workoutCohortPolicy: 'exact-visible-native-cohort',
            workouts: [expect.objectContaining({ id: one.toLowerCase() })],
          });
        }
      }
      if (scenario === 'approved' || narrow) {
        expect(dispatched).toMatchObject({ ok: true });
        expect(generate).toHaveBeenCalledTimes(1);
      } else {
        expect(dispatched).toMatchObject({ ok: false });
        expect(generate).not.toHaveBeenCalled();
        dispatching = false;
        nativeAuthorized = true;
        deviceUnlocked = true;
        revision = 'v1:' + 'a'.repeat(64);
        await expect(reprove()).resolves.toBe(false);
      }
    } finally {
      NativeModules.OrotConsentFingerprint = before;
      NativeModules.ConversationExecutionModule = originalBridge;
      lane.close();
    }
  },
);
