import {
  createManualHistoryRepository,
  createRecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { loadOverviewMetrics } from '../../routes/overview/metricLoader';
import { assertRetainedRecordsCurrent } from '../../storage/retainedRecordFreshness';
import { createHealthContextReader } from '../healthContext/reader';
import { createLocalEvidenceData } from '../localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../localEvidenceRepository';

export const window = {
  fromInclusive: '2026-10-01T00:00:00Z',
  toExclusive: '2026-10-05T00:00:00Z',
  timeZone: 'UTC',
};
export const signal = () => new AbortController().signal;

/** What each read finds of one ID that a document and a measurement share. */
export async function found(database: SqlDatabase, id: string) {
  const evidence = createLocalHealthEvidenceRepository(database);
  const data = createLocalEvidenceData(database);
  const { candidates } = await data.readCandidates('심박수', signal());
  return {
    document: {
      read: (await evidence.readRecord('source_record', id)) !== null,
      source: (await evidence.querySource(id)).status === 'available',
      retained: await retained(database, 'source_record', id),
    },
    measurement: {
      read: (await evidence.readRecord('health_observation', id)) !== null,
      search: candidates.some(row => row.record.id === id),
      chunk:
        (await data.loadCurrentChunks([{ kind: 'health_observation', id }]))
          .length > 0,
      period: (await period(database)).includes('72'),
      atAGlance: Boolean(
        (await loadOverviewMetrics(database, new Date('2026-10-01T12:00:00Z')))
          .metrics.heartRate,
      ),
      retained: await retained(database, 'health_observation', id),
    },
  };
}

const period = async (database: SqlDatabase) =>
  JSON.stringify(
    await createHealthContextReader(database)(window, ['measurements']),
  );

async function retained(
  database: SqlDatabase,
  kind: 'source_record' | 'health_observation',
  id: string,
) {
  const row = await createRecordRepository(database).get(kind, id);
  return assertRetainedRecordsCurrent(
    database,
    [{ kind, id, revision: fingerprint(row) }],
    createManualHistoryRepository(database),
  ).then(
    () => true,
    () => false,
  );
}
