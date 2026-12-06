import type { EvidenceSearchTool } from '@orot/agent-runtime';
import type { HealthObservation } from '@orot/domain';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { readSelectedOverviewProjection } from '../../../routes/overview/selectedOverviewSnapshot';

/** Compare a source-less newest Sleep summary with the exact typed episode lookup. */
export async function expectSourceLessSleepEpisodeUnavailable(
  database: SqlDatabase,
  now: Date,
  record: HealthObservation,
  search: () => ReturnType<EvidenceSearchTool['search']>,
) {
  const records = createRecordRepository(database);
  // The daily summary can show a source-less sample; it cannot establish a typed episode.
  const withoutSourceAt = new Date(2035, 0, 20, 12).toISOString();
  await records.put('health_observation', {
    ...record,
    id: 'source-less-latest-sleep',
    effectiveAt: withoutSourceAt,
    recordedAt: withoutSourceAt,
    ingestedAt: withoutSourceAt,
    endedAt: new Date(2035, 0, 20, 13).toISOString(),
    provenance: { ...record.provenance, source: { system: 'healthkit' } },
  });
  const projection = await readSelectedOverviewProjection(database, now);
  expect(projection.selection).toContain('sleep');
  expect(projection.chart.metrics.sleep?.latest.date).toBe('2035-01-20');
  expect(projection.chart.metrics.sleep?.sleepEpisode).toBeUndefined();

  const unavailable = await search();
  expect(unavailable).toEqual({
    items: [],
    coverage: [
      {
        sourceKind: 'personal_record',
        searchedSourceIds: [],
        gaps: ['overview_sleep_episode_unavailable'],
        truncated: false,
        resultLimit: 1,
        returnedCount: 0,
        // An unreadable view is reported to the model but does not block.
        unavailable: true,
      },
    ],
    conflicts: [],
  });
  await records.delete('health_observation', 'source-less-latest-sleep');
}
