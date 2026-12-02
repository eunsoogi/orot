import { NativeModules } from 'react-native';
import { overviewWorkoutReadWindow } from '../../../routes/overview/overviewWorkoutSnapshotRecovery';
import {
  one,
  resultFor,
  setup,
} from '../../../routes/overview/testSupport/overviewWorkoutCardHarness';
import { openLocalAgentMemoryDatabase } from '../../../storage/secureDatabase';
import { acquireIndependentReadEpoch } from '../../../storage/protectedReadEpoch';
import { createConversationHeartRateTool } from '../conversationHeartRateTool';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { prepareApprovedOverviewWorkoutHeartRate } from '../overviewWorkoutHeartRateRead';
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

test.each([true, false])(
  'the public Overview workout lookup requires the existing scoped approval (%s)',
  async approved => {
    const lane = await setup();
    const before = NativeModules.OrotConsentFingerprint;
    NativeModules.OrotConsentFingerprint = {
      sha256: async (value: string) =>
        require('node:crypto').createHash('sha256').update(value).digest('hex'),
    };
    const now = new Date();
    const { period } = overviewWorkoutReadWindow(undefined, now);
    const abort = new AbortController();
    const operationRunId = 'overview-workout-test';
    const registry = new LocalEvidenceReferenceRegistry();
    const dispatch = createTypedHeartRateDispatch();
    const confirm = jest.fn(async () => approved);
    const generic = jest.fn(async () => {
      throw new Error('Unexpected generic heart rate read.');
    });
    let revision = 'v1:' + 'a'.repeat(64);
    lane.queryWorkoutPeriodHeartRate.mockImplementation(async request => ({
      ...resultFor(request),
      membershipRevision: revision,
    }));
    try {
      const database = await openLocalAgentMemoryDatabase();
      const tool = createConversationHeartRateTool({
        read: generic,
        readOverviewWorkoutHeartRate: (scope, signal, current) =>
          prepareApprovedOverviewWorkoutHeartRate(
            scope,
            {
              database,
              repository: lane.repository,
              signal,
              current,
              confirm: async () => true,
            },
            now,
          ),
        protectedDataAvailable: async () => true,
        acquireSourceEpoch: () => acquireIndependentReadEpoch(database),
        registry,
        owner: { operationRunId, signal: abort.signal },
        observer: { confirmTypedHeartRate: confirm },
        dispatch,
        model: {
          current: () => true,
          recheck: async () => true,
          details: {
            providerId: 'synthetic',
            modelId: 'fixture',
            modelName: 'Fixture',
            recipient: 'This device',
            remoteProcessing: false,
          },
        },
      });
      const proposed = { category: 'workout_heart_rate', ...period };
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
      expect(result.items[0]?.content).toContain('"meanBpm":120');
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
      revision = 'v1:' + 'b'.repeat(64);
      await expect(reprove()).resolves.toBe(false);
    } finally {
      NativeModules.OrotConsentFingerprint = before;
      lane.close();
    }
  },
);
