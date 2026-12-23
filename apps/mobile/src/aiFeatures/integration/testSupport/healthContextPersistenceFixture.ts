import { openMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import {
  healthObservation,
  audioSource,
} from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { registerHealthContextEvidence } from '../healthContextEvidence';
import { captureSymptomSummarySources } from '../symptomSummarySources';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import type { SavedSymptomSummary } from '../../../diseaseHypotheses/savedSummaries';

export const window = {
  fromInclusive: '2026-10-01T00:00:00Z',
  toExclusive: '2026-10-05T00:00:00Z',
  timeZone: 'UTC',
};
export const signal = new AbortController().signal;

// Optional file backing lets lifecycle tests close the actual SQLite connection.
export async function healthContextFixture(
  sourceId?: string,
  databasePath = ':memory:',
  summaryText = '심박수 128 count/min 기록이 있어요.',
  /** Additional synthetic heart-rate samples inside the cited window, written
   * before the period is captured so the saved revision includes them. */
  syntheticPeriodObservations = 0,
  /** Extra synthetic rows written before the period is captured. */
  seedPeriod?: (
    repository: ReturnType<typeof createRecordRepository>,
  ) => Promise<void>,
  openDatabase: (
    path: string,
  ) => ReturnType<
    typeof createHealthEvidenceTestDatabase
  > = createHealthEvidenceTestDatabase,
  /** The cited record's ID, for example one that an Apple Health sync owns. */
  insideId = 'inside',
) {
  const connection = await openMigratedConnection(openDatabase(databasePath));

  await connection.database.execute('PRAGMA foreign_keys = ON');
  const repository = createRecordRepository(connection.database);
  const read = createHealthContextReader(connection.database);
  if (sourceId) await repository.put('source_record', audioSource(sourceId));
  await seedPeriod?.(repository);
  if (syntheticPeriodObservations > 0) {
    const start = Date.parse(window.fromInclusive);
    const span = Date.parse(window.toExclusive) - start;
    await repository.transaction(async writer => {
      for (let index = 0; index < syntheticPeriodObservations; index++) {
        const at = new Date(
          start +
            Math.floor(
              (span * (index + 1)) / (syntheticPeriodObservations + 2),
            ),
        ).toISOString();
        await writer.put('health_observation', {
          ...healthObservation(`synthetic-volume-${index}`, 'heart_rate', at),
          ingestedAt: window.toExclusive,
        });
      }
    });
  }
  const observation = healthObservation(
    insideId,
    'heart_rate',
    '2026-10-01T01:00:00Z',
  );
  const inside = sourceId
    ? {
        ...observation,
        provenance: { origin: 'derived' as const, sourceRecordIds: [sourceId] },
      }
    : observation;
  await repository.put('health_observation', inside);
  const registry = new LocalEvidenceReferenceRegistry();
  const report = await read(window, ['measurements']);
  const item = registerHealthContextEvidence({
    registry,
    read,
    report,
    scope: {
      kind: 'health_context_period',
      version: 1,
      topic: 'measurements',
      window,
    },
  });
  const captured = await captureSymptomSummarySources(
    {
      presentation: 'symptom_summary',
      hypotheses: [
        {
          title: '심박 기록',
          summary: summaryText,
          supportingEvidence: [item],
          contraryEvidence: [],
          missingData: [],
          uncertainty: '',
        },
      ],
    },
    registry,
    signal,
  );
  const saved: SavedSymptomSummary = {
    ...captured,
    inputLineage: 'complete',
    id: 'period-summary',
    createdAt: '2026-10-05T00:00:00Z',
    modelName: 'Synthetic',
    modelId: 'synthetic',
    providerId: 'synthetic',
  };
  return {
    ...connection,
    repository,
    read,
    registry,
    report,
    inside,
    item,
    saved,
    storage: createSymptomSummaryStorage(connection.database),
  };
}
