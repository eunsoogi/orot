import { bindResultCoverage } from '../../../conversationTools/evidenceSearchCoverage';
import { createLocalEvidenceSnapshot } from '../evidenceSnapshot';
import { healthContextFixture } from '../testSupport/healthContextPersistenceFixture';

describe('reviewed_memory coverage propagation on excluded rows', () => {
  test('resultCoverage propagates unavailable on all-excluded reviewed_memory and stays non-blocking on partial exclusion', async () => {
    const f = await healthContextFixture();
    try {
      const row = {
        vector: new Float32Array(),
        tags: [],
        entities: [],
        importance: 0.5,
        createdAt: Date.parse('2026-10-04T00:00:00.000Z'),
        reinforcements: 0,
      };
      const badRow = {
        ...row,
        id: 'm-bad',
        text: 'bad',
        meta: { kind: 'invalid' as never },
      };
      const validRow = {
        ...row,
        id: 'm-ok',
        text: 'Synthetic reviewed sleep note',
        meta: {
          kind: 'reviewed_interaction' as const,
          provenance: { sourceIds: [], reviewState: 'human_reviewed' as const },
        },
      };
      const common = {
        inventory: {
          inventoryComplete: true,
          availableKinds: ['health_observation'] as const,
          queriedKinds: ['health_observation'] as const,
          unsupportedKinds: [] as const,
          truncatedKinds: [] as const,
        },
        records: [],
        persistedChunks: [],
        loadCurrentPersistedChunks: async () => [],
        staleArtifacts: [],
        loadCurrentStaleArtifacts: async () => [],
        repository: {} as never,
        memoryStorage: { listRecords: async () => [validRow] },
        registry: f.registry,
      };
      const req = {
        allowedScope: { sourceKinds: ['reviewed_memory'] as const },
        resultLimit: 8,
      } as never;

      const allExcluded = await createLocalEvidenceSnapshot({
        ...common,
        memoryRecords: [badRow],
      });
      const covAll = bindResultCoverage(
        () => allExcluded.coverage,
        req,
        'reviewed_memory',
      )([], false);
      expect(covAll.unavailable).toBe(true);
      expect(covAll.truncated).toBe(false);
      expect(covAll.gaps.length).toBeGreaterThan(0);

      const partial = await createLocalEvidenceSnapshot({
        ...common,
        memoryRecords: [validRow, badRow],
      });
      const covPartial = bindResultCoverage(
        () => partial.coverage,
        req,
        'reviewed_memory',
      )(
        partial.items.filter(i => i.sourceKind === 'reviewed_memory'),
        false,
      );
      expect(covPartial.unavailable).toBeUndefined();
      expect(covPartial.truncated).toBe(false);
      expect(covPartial.gaps).toEqual([]);
      expect(covPartial.returnedCount).toBe(1);
      // The rows that were left out stay stated without blocking the answer.
      expect(covPartial.limitations).toEqual(covAll.gaps);
      expect(covAll.limitations).toBeUndefined();
    } finally {
      f.close();
    }
  });
});
