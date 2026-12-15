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
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { withOverviewHeartRateView } from '../../../conversationTools/overviewHeartRateView';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createProtectedOverviewWorkoutHeartRateSource } from '../protectedOverviewWorkoutHeartRateSource';
import { hasHeartRateAnswerSource } from '../heartRateAnswerReuse';
import { revalidateWithLocalDeletionGuard } from '../deletionAwareEvidence';
import type { AiFeatureLocalData } from '../localData';
import type { JsonObject } from '@orot/model-runtime';

jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test.each([
  'current',
  'narrow-period',
  'healthkit-revoked',
  'device-locked',
  'source-replaced',
] as const)(
  'local-health-context reads Overview workout heart rate only from its proven association (%s)',
  async scenario => {
    const narrow = scenario === 'narrow-period';
    const lane = await setup();
    const before = NativeModules.OrotConsentFingerprint;
    NativeModules.OrotConsentFingerprint = {
      sha256: async (value: string) =>
        require('node:crypto').createHash('sha256').update(value).digest('hex'),
    };
    const originalBridge = NativeModules.ConversationExecutionModule;
    let deviceUnlocked = true;
    let nativeAuthorized = true;
    NativeModules.ConversationExecutionModule = {
      encounterProtectedDataGeneration: async () =>
        deviceUnlocked ? '00000000-0000-0000-0000-000000000001' : null,
    };
    const { period } = overviewWorkoutReadWindow();
    const abort = new AbortController();
    const operationRunId = 'overview-workout-test';
    const registry = new LocalEvidenceReferenceRegistry();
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
      const data = {
        readOverviewWorkoutHeartRateSource:
          createProtectedOverviewWorkoutHeartRateSource(
            database,
            isCurrentLocalAgentMemoryDatabase,
          ),
      } as AiFeatureLocalData;
      const tool = withOverviewHeartRateView(
        createHealthContextTool(generic, registry, 'rag'),
        data,
        registry,
        { operationRunId, signal: abort.signal },
        () => true,
      );
      const requested = narrow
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
      const window = {
        ...requested,
        timeZone: 'UTC',
        heartRate: 'workout_heart_rate',
      };
      const request = (input: JsonObject) => ({
        operationRunId,
        operationKey: 'workout-overview',
        input,
        signal: abort.signal,
        allowedScope: { sourceKinds: ['personal_record' as const] },
        resultLimit: 1,
        maxPayloadBytes: 4096,
      });
      // Without the Overview association the category is refused, not substituted.
      const plain = tool.parseInput({ window });
      if (!plain) throw new Error('Missing plain workout category input.');
      await expect(tool.search(request(plain))).resolves.toMatchObject({
        items: [],
        coverage: [
          { gaps: ['workout_heart_rate_exact_association_unavailable'] },
        ],
      });
      expect(lane.queryWorkoutPeriodHeartRate).not.toHaveBeenCalled();
      const input = tool.parseInput({ window, view: 'overview_heart_rate' });
      if (!input) throw new Error('Missing Overview workout input.');
      const result = await tool.search(request(input));
      expect(generic).not.toHaveBeenCalled();
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      if (!('items' in result)) throw new Error('Missing workout evidence.');
      expect(result.items).toHaveLength(1);
      const expectedFact = {
        category: 'workout_heart_rate',
        ...requested,
        meanBpm: narrow ? 100 : 120,
      };
      expect(result.items[0]?.content).toBe(
        'overview_workout_heart_rate: ' + JSON.stringify(expectedFact),
      );
      expect(JSON.stringify(result)).not.toContain(one.toLowerCase());
      expect(hasHeartRateAnswerSource(result.items, registry)).toBe(true);
      const reprove = () =>
        revalidateWithLocalDeletionGuard(
          result.items,
          abort.signal,
          registry.revalidateEvidence.bind(registry),
          registry.resolve.bind(registry),
        );
      await expect(reprove()).resolves.toBe(true);
      if (narrow) {
        // The read and its reproof use the requested bounds and leave the
        // older workout out of the native cohort.
        const calls = lane.queryWorkoutPeriodHeartRate.mock.calls;
        expect(calls.length).toBeGreaterThan(1);
        for (const [workoutQuery] of calls)
          expect(workoutQuery).toMatchObject({
            ...requested,
            workoutCohortPolicy: 'exact-visible-native-cohort',
            workouts: [expect.objectContaining({ id: one.toLowerCase() })],
          });
      }
      // A change at the native boundary after the read retires the evidence
      // before any answer can be grounded on it.
      if (scenario === 'healthkit-revoked') nativeAuthorized = false;
      if (scenario === 'device-locked') deviceUnlocked = false;
      if (scenario === 'source-replaced') revision = 'v1:' + 'b'.repeat(64);
      await expect(reprove()).resolves.toBe(scenario === 'current' || narrow);
    } finally {
      NativeModules.OrotConsentFingerprint = before;
      NativeModules.ConversationExecutionModule = originalBridge;
      lane.close();
    }
  },
);
