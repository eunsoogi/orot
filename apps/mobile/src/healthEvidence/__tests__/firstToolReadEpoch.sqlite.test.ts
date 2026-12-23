import { createRecordRepository } from '@orot/storage';
import {
  prepareReportDatabase,
  reportObservation,
} from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { initializeMemoryOnlyTempStore } from '../../storage/memoryOnlyTempStore';
import { independentReadMutation } from '../../storage/protectedReadLease';
import { openFinalSaveSqlite } from '../../storage/testSupport/finalSaveSqlite';
import { ensureHealthContextGeneration } from '../healthContext/generation';
import { createLocalEvidenceData } from '../localEvidenceData';

const window = {
  fromInclusive: '2035-01-01T00:00:00Z',
  toExclusive: '2035-01-29T00:00:00Z',
  timeZone: 'UTC',
};
type Data = ReturnType<typeof createLocalEvidenceData>;
const signal = () => new AbortController().signal;

/** A Health Pattern proves its period once, then lets the model read. The first
 * read of a new local data owner must not look like a change of the records. */
test.each<[string, (data: Data) => Promise<unknown>]>([
  [
    'record overview',
    data =>
      data.readCandidates('synthetic', signal(), {
        selection: 'health_overview',
        timeRange: window,
      }),
  ],
  ['record search', data => data.readCandidates('heart rate', signal())],
  [
    'health summary',
    data => data.readHealthContext!(window, ['measurements'], signal()),
  ],
])(
  'a first %s keeps the proof of an unchanged database',
  async (_name, read) => {
    const f = openFinalSaveSqlite(true);
    try {
      const { database } = f;
      await prepareReportDatabase(database);
      await database.transaction(ensureHealthContextGeneration);
      await initializeMemoryOnlyTempStore(database);
      const before = independentReadMutation(database);
      expect(before).toEqual(expect.any(Number));
      await read(createLocalEvidenceData(database));
      expect(independentReadMutation(database)).toBe(before);
      // A real change still retires the proof.
      await createRecordRepository(database).put('health_observation', {
        ...reportObservation,
        id: 'synthetic-later-change',
      });
      expect(independentReadMutation(database)).not.toBe(before);
    } finally {
      f.close();
    }
  },
);

test('a connection without the memory-only proof still sets the policy first', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    const statements: string[] = [];
    f.hooks.direct = sql => {
      statements.push(sql);
    };
    await createLocalEvidenceData(f.database).readCandidates(
      'heart rate',
      signal(),
    );
    expect(statements[0]).toBe('PRAGMA temp_store = MEMORY');
  } finally {
    f.close();
  }
});
