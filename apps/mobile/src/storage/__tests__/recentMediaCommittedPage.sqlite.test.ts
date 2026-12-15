import { withMigratedConnection } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { readCommittedRecentSourcePage } from '../committedRecentSourcePage';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { openInterleavableRecentSourceDatabase } from '../testSupport/interleavableRecentSourceDatabase';

const sqlWrite = 'UPDATE synthetic_media_epoch SET revision=revision+1';

// Replaces the former witness-refusal outcomes: a page read in one committed
// transaction is shown even when a writer follows it before JavaScript
// resumes, and an unguarded owner no longer turns the page into a failure.
test.each(['unguarded owner', 'writer after native settlement'] as const)(
  'publishes the committed media page with %s',
  async mode => {
    const f = openInterleavableRecentSourceDatabase();
    await withMigratedConnection(f, async () => {
      await f.database.execute(
        'CREATE TABLE synthetic_media_epoch(revision INTEGER)',
      );
      await f.database.execute('INSERT INTO synthetic_media_epoch VALUES(0)');
      await createRecordRepository(f.database).put('source_record', {
        id: 'synthetic-private-id',
        sourceKind: 'medical_document',
        ingestedAt: '2026-11-25T00:00:00Z',
        title: 'Synthetic private body',
        provenance: { origin: 'imported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
      });
      const database: SqlDatabase =
        mode === 'writer after native settlement'
          ? guardedNativeDatabase<SqlDatabase>({
              execute: (sql, binds) => f.database.execute(sql, binds),
              async transaction(operation) {
                await f.database.transaction(operation);
                await database.execute(sqlWrite);
              },
            })
          : { ...f.database };
      const rows = await readCommittedRecentSourcePage(database);
      expect(rows.map(row => row.id)).toEqual(['synthetic-private-id']);
    });
  },
);

test('a genuine SQLite failure still rejects the media page', async () => {
  const f = openInterleavableRecentSourceDatabase();
  try {
    // No migrations: the source table is missing.
    await expect(readCommittedRecentSourcePage(f.database)).rejects.toThrow();
  } finally {
    f.close();
  }
});
