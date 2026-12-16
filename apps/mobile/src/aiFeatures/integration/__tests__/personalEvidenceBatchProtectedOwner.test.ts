import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../../test-support/opSqliteFileQueueFixture';
import { readCurrentEvidenceChunks } from '../../../healthEvidence/currentEvidenceChunks';
import {
  acquireIndependentReadEpoch,
  guardedNativeDatabase,
} from '../../../storage/protectedReadEpoch';
import { healthObservation } from '../testSupport/personalEvidenceTestSupport';

test('reading an exact batched snapshot does not retire a concurrent protected reader', async () => {
  const f = openOpSqliteFileQueue();
  const database = guardedNativeDatabase(f.database);
  try {
    await prepareBorrowedDatabase(database);
    await database.execute('PRAGMA temp_store = MEMORY');
    const writer = createRecordRepository(database);
    for (const id of ['second', 'first']) {
      const row = healthObservation(id, []);
      if (row.kind !== 'health_observation') throw Error('Invalid row.');
      await writer.put(row.kind, row.record);
    }
    const prior = acquireIndependentReadEpoch(database);
    if (!prior?.current()) throw Error('Expected a genuinely guarded owner.');
    const retired = jest.fn();
    const unsubscribe = prior.beforeDispatch(retired);
    try {
      const result = await readCurrentEvidenceChunks(
        database,
        [
          { kind: 'health_observation', id: 'second' },
          { kind: 'health_observation', id: 'first' },
        ],
        undefined,
        true,
      );
      expect(result).toHaveLength(2);
      expect(retired).not.toHaveBeenCalled();
      expect(prior.current()).toBe(true);
      await database.execute('DELETE FROM health_observations WHERE id = ?', [
        'first',
      ]);
      expect(retired).toHaveBeenCalledTimes(1);
      expect(prior.current()).toBe(false);
    } finally {
      unsubscribe?.();
      prior.dispose();
    }
  } finally {
    await f.close();
  }
});
