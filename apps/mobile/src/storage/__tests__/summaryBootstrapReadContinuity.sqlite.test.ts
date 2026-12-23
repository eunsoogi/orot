import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { agentMemoryDatabaseFacade } from '../agentMemoryDatabaseFacade';
import {
  acquireIndependentReadEpoch,
  guardedNativeDatabase,
} from '../protectedReadEpoch';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';

test('a new Summary adapter on the prepared primary does not retire an enrolled reader', async () => {
  const source = openSqliteTestDatabase(':memory:');
  const owner = guardedNativeDatabase(source.database);
  const facade = agentMemoryDatabaseFacade(owner);
  await prepareBorrowedDatabase(owner);
  await completeCanonicalLocalStorageSetup(
    owner,
    createRecordRepository(owner),
    () => true,
  );
  const epoch = acquireIndependentReadEpoch(owner);
  const close = epoch?.beginPhysicalReader();
  expect(close).toBeDefined();
  const reopened = createSymptomSummaryStorage(facade).prepareRetentionGuards();
  try {
    const state = await Promise.race([
      reopened.then(() => 'settled'),
      new Promise(resolve => setImmediate(() => resolve('parked'))),
    ]);
    expect(epoch?.current()).toBe(true);
    expect(state).toBe('settled');
  } finally {
    close?.(true);
    epoch?.dispose();
    await reopened;
    source.close();
  }
});

test('owner cache reinstalls a dropped guard before proceeding and normal deletion still closes Summary', async () => {
  const source = openSqliteTestDatabase(':memory:');
  const owner = guardedNativeDatabase(source.database);
  const facade = agentMemoryDatabaseFacade(owner);
  const trigger = 'summary_source_deleted_health_observation';
  try {
    await prepareBorrowedDatabase(owner);
    await createSymptomSummaryStorage(owner).prepareRetentionGuards();
    await owner.execute('DROP TRIGGER ' + trigger);
    const hasGuard = async () =>
      (
        await owner.execute(
          'SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?',
          ['trigger', trigger],
        )
      ).rows.length;
    expect(await hasGuard()).toBe(0);
    await createSymptomSummaryStorage(facade).prepareRetentionGuards();
    expect(await hasGuard()).toBe(1);
    const now = '2035-01-01T00:00:00Z';
    const records = createRecordRepository(owner);
    await records.put('health_observation', {
      id: 'summary-source',
      effectiveAt: now,
      recordedAt: now,
      ingestedAt: now,
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      observationKind: 'measurement',
      concept: 'heart_rate',
      value: { kind: 'quantity', amount: 72, unit: 'count/min' },
    });
    await owner.execute(
      'INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json) VALUES (?, ?, ?, ?)',
      ['fixture-summary', now, 'synthetic', '{"inputLineage":"complete"}'],
    );
    await owner.execute(
      'INSERT INTO symptom_summary_sources (summary_id, record_kind, record_id) VALUES (?, ?, ?)',
      ['fixture-summary', 'health_observation', 'summary-source'],
    );
    await records.delete('health_observation', 'summary-source');
    const closed = await owner.execute(
      'SELECT id FROM conversation_invalid_summaries WHERE id = ?',
      ['fixture-summary'],
    );
    expect(closed.rows).toHaveLength(1);
  } finally {
    source.close();
  }
});

test('failed setup is not reused and a different connection needs independent setup', async () => {
  const first = openSqliteTestDatabase(':memory:');
  const second = openSqliteTestDatabase(':memory:');
  const owner = guardedNativeDatabase(first.database);
  const replacement = guardedNativeDatabase(second.database);
  try {
    await prepareBorrowedDatabase(owner);
    await prepareBorrowedDatabase(replacement);
    jest
      .spyOn(first.database, 'transaction')
      .mockRejectedValueOnce(new Error('Synthetic setup submission rejected.'));
    await expect(
      createSymptomSummaryStorage(owner).prepareRetentionGuards(),
    ).rejects.toThrow('Synthetic setup');
    await expect(
      createSymptomSummaryStorage(
        agentMemoryDatabaseFacade(owner),
      ).prepareRetentionGuards(),
    ).resolves.toBeUndefined();
    const other = jest.spyOn(second.database, 'transaction');
    await createSymptomSummaryStorage(replacement).prepareRetentionGuards();
    expect(other).toHaveBeenCalledTimes(1);
  } finally {
    first.close();
    second.close();
  }
});
