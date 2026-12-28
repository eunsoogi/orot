import { listAbsentSourceIds } from '../src/recordSourcePresence';
import { createRecordRepository } from '../src/repository';
import { runMigrations } from '../src/migrations';
import { healthObservation } from './localQueryTestSupport';
import { openSqliteTestDatabase } from './sqliteTestDatabase';

test('a source is present as a row of its own or as the sample a record names', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    const records = createRecordRepository(database);
    const observation = healthObservation('row', 'heart_rate', '2026-10-01T01:00:00Z');
    const over = (id: string, sourceRecordIds: string[]) => ({
      ...observation,
      id,
      provenance: { ...observation.provenance, sourceRecordIds },
    });
    await records.put('health_observation', over('row', ['one-sample']));
    await records.put('health_observation', over('other', ['two', 'samples']));
    await database.execute(
      "INSERT INTO manual_history_entries (id, entry_kind, date_known, recorded_at, ingested_at, payload_json) VALUES ('entry', 'note', 0, '2026-10-01', '2026-10-01', '{}')",
    );
    const ids = ['row', 'one-sample', 'two', 'samples', 'entry', 'gone'];
    expect(await listAbsentSourceIds(database, ids)).toEqual(['gone']);
    expect(await listAbsentSourceIds(database, [])).toEqual([]);

    await records.delete('health_observation', 'other');
    expect(await listAbsentSourceIds(database, ids)).toEqual(['two', 'samples', 'gone']);
  } finally {
    close();
  }
});
