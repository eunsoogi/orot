import { initializeOpenedEncryptedStorage } from '../src';
import { createDatabase } from './sourceEvidenceTestSupport';

test('initializes and returns a repository on the already-open connection', async () => {
  const database = createDatabase();
  const markReady = jest.fn(async () => {
    const schema = await database.execute(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='source_records'",
    );
    expect(schema.rows).toHaveLength(1);
  });
  try {
    const repository = await initializeOpenedEncryptedStorage(database, markReady);
    const timestamp = '2026-01-01T00:00:00.000Z';
    await repository.put('source_record', {
      id: 'fixture',
      sourceKind: 'medical_document',
      effectiveAt: timestamp,
      recordedAt: timestamp,
      ingestedAt: timestamp,
      provenance: { origin: 'imported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
    });
    const rows = await database.execute("SELECT id FROM source_records WHERE id='fixture'");
    expect(rows.rows).toEqual([{ id: 'fixture' }]);
    expect(markReady).toHaveBeenCalledTimes(1);
  } finally {
    await database.closeAsync?.();
  }
});

test('ready rejection retires the exact already-open connection', async () => {
  const database = createDatabase();
  const readyError = new Error('fixture owner retired before ready');
  const close = jest.spyOn(database, 'closeAsync');
  await expect(
    initializeOpenedEncryptedStorage(database, async () => {
      throw readyError;
    }),
  ).rejects.toBe(readyError);
  expect(close).toHaveBeenCalledTimes(1);
  await expect(database.execute('SELECT 1')).rejects.toThrow();
});

test('a connection retired during the readiness write cannot publish its repository', async () => {
  const database = createDatabase();
  let current = true;
  const close = jest.spyOn(database, 'closeAsync');
  const ready = jest.fn(async () => {
    // Retire after successful migration, while the readiness step is pending.
    await database.execute('SELECT count(*) FROM source_records');
    current = false;
  });
  await expect(initializeOpenedEncryptedStorage(database, ready, () => current)).rejects.toThrow(
    'The encrypted database setup owner retired.',
  );
  expect(ready).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  await expect(database.execute('SELECT 1')).rejects.toThrow();
});
