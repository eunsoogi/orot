import { periodRemovalIndexDefinitions } from '../src/periodProvenanceIndexes';
import { listUnusableSourceIds } from '../src/recordSourcePresence';
import { createRecordRepository } from '../src/repository';
import { runMigrations } from '../src/migrations';
import { healthObservation } from './localQueryTestSupport';
import { openSqliteTestDatabase } from './sqliteTestDatabase';

const usable = (kind: string) => (kind === 'health_observation' ? "AND r.id <> 'kept-back'" : '');

test('only a usable import or a current history entry stands for a cited source', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    const records = createRecordRepository(database);
    const observation = healthObservation('row', 'heart_rate', '2026-10-01T01:00:00Z');
    const put = (id: string, origin: 'imported' | 'derived', sourceRecordIds: string[]) =>
      records.put('health_observation', {
        ...observation,
        id,
        provenance: {
          origin,
          sourceRecordIds,
          ...(origin === 'imported' && { source: { system: 'healthkit' } }),
        },
      });
    await put('one', 'imported', ['sample']);
    await put('pair', 'imported', ['correlation', 'component']);
    await put('derived', 'derived', ['deleted']);
    await put('derived-pair', 'derived', ['deleted', 'also-deleted']);
    await put('kept-back', 'imported', ['kept-back-sample']);
    for (const [id, supersedes] of [
      ['old-entry', null],
      ['entry', 'old-entry'],
    ])
      await database.execute(
        "INSERT INTO manual_history_entries (id, entry_kind, date_known, recorded_at, ingested_at, supersedes_id, payload_json) VALUES (?, 'note', 0, '2026-10-01', '2026-10-01', ?, '{}')",
        [id!, supersedes!],
      );
    const present = ['sample', 'correlation', 'component', 'entry'];
    const gone = ['deleted', 'also-deleted', 'kept-back-sample', 'kept-back', 'old-entry'];
    expect(await listUnusableSourceIds(database, [...present, ...gone], usable)).toEqual(gone);
    expect(await listUnusableSourceIds(database, [], usable)).toEqual([]);
  } finally {
    close();
  }
});

test('the search uses the index of the named ID, not of every imported row', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    // The app adds these two when it starts.
    for (const { sql } of periodRemovalIndexDefinitions('health_observations'))
      await database.execute(sql);
    let plan = '';
    const execute: typeof database.execute = async (sql, parameters) => {
      const { rows } = await database.execute('EXPLAIN QUERY PLAN ' + sql, parameters);
      plan = rows.map((row) => row.detail).join('\n');
      return database.execute(sql, parameters);
    };
    await listUnusableSourceIds({ execute }, ['sample'], usable);
    expect(plan).toContain('health_observations_period_singleton');
    expect(plan).not.toContain('local_query_idx');
  } finally {
    close();
  }
});
