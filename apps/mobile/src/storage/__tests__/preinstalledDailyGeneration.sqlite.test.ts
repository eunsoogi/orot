import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { prepareDailyReportGeneration } from '../../healthEvidence/healthContext/dailyReportGenerationPreparation';
import { provePreinstalledHealthGeneration } from '../../healthEvidence/healthContext/preinstalledHealthGeneration';
import { agentMemoryDatabaseFacade } from '../agentMemoryDatabaseFacade';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import {
  acquireIndependentReadEpoch,
  guardedNativeDatabase,
} from '../protectedReadEpoch';

test('preinstalled Daily generation skips all writes only under the live exact catalog and singleton', async () => {
  const fixture = openSqliteTestDatabase(':memory:');
  const replacement = openSqliteTestDatabase(':memory:');
  const db = guardedNativeDatabase(fixture.database);
  const other = guardedNativeDatabase(replacement.database);
  const facade = agentMemoryDatabaseFacade(db);
  const trigger = 'health_context_health_observations_delete';
  try {
    await prepareBorrowedDatabase(db);
    await prepareBorrowedDatabase(other);
    await completeCanonicalLocalStorageSetup(
      db,
      createRecordRepository(db),
      () => true,
    );
    expect(await provePreinstalledHealthGeneration(other)).toBe(false);
    await db.execute(
      'UPDATE health_context_generation SET mutations=7, deletions=3 WHERE singleton=1',
    );
    const reader = acquireIndependentReadEpoch(db);
    expect(reader?.current()).toBe(true);
    await prepareDailyReportGeneration(facade);
    expect(reader?.current()).toBe(true);
    reader?.dispose();
    expect(
      (
        await db.execute(
          'SELECT mutations,deletions FROM health_context_generation',
        )
      ).rows,
    ).toEqual([{ mutations: 7, deletions: 3 }]);
    await db.execute('DROP TRIGGER ' + trigger);
    expect(await provePreinstalledHealthGeneration(facade)).toBe(false);
    const stale = acquireIndependentReadEpoch(db);
    await prepareDailyReportGeneration(facade);
    expect(stale?.current()).toBe(false);
    stale?.dispose();
    expect(await provePreinstalledHealthGeneration(facade)).toBe(true);
    await db.execute('DROP TRIGGER ' + trigger);
    await db.execute(
      'CREATE TRIGGER ' +
        trigger +
        ' AFTER DELETE ON health_observations BEGIN SELECT 1; END',
    );
    expect(await provePreinstalledHealthGeneration(facade)).toBe(false);
    await db.execute('DROP TRIGGER ' + trigger);
    await prepareDailyReportGeneration(facade);
    await db.execute('DELETE FROM health_context_generation WHERE singleton=1');
    expect(await provePreinstalledHealthGeneration(facade)).toBe(false);
  } finally {
    fixture.close();
    replacement.close();
  }
});

test('a real source deletion during catalog proof wins and preserves increasing counters', async () => {
  const fixture = openSqliteTestDatabase(':memory:');
  let entered!: () => void;
  let release!: () => void;
  const reached = new Promise<void>(resolve => {
    entered = resolve;
  });
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  let pause = false;
  let generationWrites = 0;
  const db = guardedNativeDatabase({
    execute: fixture.database.execute,
    transaction: work =>
      fixture.database.transaction(tx =>
        work({
          ...tx,
          async execute(query, parameters) {
            const result = await tx.execute(query, parameters);
            if (
              pause &&
              query.startsWith('SELECT name, sql FROM main.sqlite_master')
            ) {
              entered();
              await held;
            }
            if (
              pause &&
              query.startsWith(
                'CREATE TABLE IF NOT EXISTS health_context_generation',
              )
            )
              generationWrites++;
            return result;
          },
        }),
      ),
  });
  const records = createRecordRepository(db);
  const at = '2035-01-01T00:00:00Z';
  let preparation: Promise<void> | undefined;
  try {
    await prepareBorrowedDatabase(db);
    await completeCanonicalLocalStorageSetup(db, records, () => true);
    await records.put('health_observation', {
      id: 'synthetic-generation-source',
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
      observationKind: 'measurement',
      concept: 'heart_rate',
      value: { kind: 'quantity', amount: 72, unit: 'count/min' },
    });
    const before = (
      await db.execute(
        'SELECT mutations,deletions FROM health_context_generation',
      )
    ).rows[0]!;
    pause = true;
    preparation = prepareDailyReportGeneration(agentMemoryDatabaseFacade(db));
    await reached;
    // The guarded dispatch retires the read immediately. SQLite may
    // settle the queued write only after the held callback completes.
    const deletion = db.execute(
      'DELETE FROM health_observations WHERE id = ?',
      ['synthetic-generation-source'],
    );
    release();
    await Promise.all([preparation, deletion]);
    expect(generationWrites).toBe(1);
    expect(
      (
        await db.execute(
          'SELECT mutations,deletions FROM health_context_generation',
        )
      ).rows,
    ).toEqual([
      {
        mutations: Number(before.mutations) + 1,
        deletions: Number(before.deletions) + 1,
      },
    ]);
  } finally {
    release();
    await preparation;
    fixture.close();
  }
});
