import {
  createLocalRecordQueryRepository,
  createRecordRepository,
  runMigrations,
  type SqlDatabase,
} from '../src';
import { healthObservation } from './localQueryTestSupport';
import { markedDeletedIds } from './markedDeletedIds';
import { openSqliteTestDatabase } from './sqliteTestDatabase';

const schema = async (database: SqlDatabase) =>
  (await database.execute('SELECT type, name, sql FROM sqlite_master ORDER BY name')).rows;
const writes = async (database: SqlDatabase) =>
  (await database.execute('SELECT total_changes() AS changes')).rows;

test('a store from before the marks gets their tables once, and later starts write nothing', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    const current = await schema(database);
    await database.execute('DROP TABLE agent_memory_removed_sources');
    await database.execute('DROP TABLE typed_deletion_markers');
    await runMigrations(database);
    expect(await schema(database)).toEqual(current);

    await database.execute("INSERT INTO agent_memory_removed_sources VALUES ('kept-mark')");
    const before = await writes(database);
    await runMigrations(database);
    expect(await writes(database)).toEqual(before);
    expect(await schema(database)).toEqual(current);
    expect((await database.execute('SELECT * FROM agent_memory_removed_sources')).rows).toEqual([
      { source_id: 'kept-mark' },
    ]);
  } finally {
    close();
  }
});

test.each(['source_deletion_tombstones', 'agent_memory_removed_sources'])(
  'a query leaves out a record marked in %s, and keeps one whose mark names another kind',
  async (table) => {
    const { database, close } = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(database);
      const records = createRecordRepository(database);
      for (const id of ['marked', 'marked-as-dose', 'kept'])
        await records.put(
          'health_observation',
          healthObservation(id, 'heart_rate', '2026-10-01T06:00:00Z'),
        );
      await database.execute('INSERT INTO typed_deletion_markers VALUES (?, ?, ?), (?, ?, ?)', [
        ...[table, 'marked', 'health_observation'],
        ...[table, 'marked-as-dose', 'dose_event'],
      ]);
      await database.execute(`INSERT INTO ${table} VALUES ('marked'), ('marked-as-dose')`);

      const { records: found } = await createLocalRecordQueryRepository(
        database,
      ).queryHealthObservations({
        fromInclusive: '2026-10-01T00:00:00Z',
        toExclusive: '2026-10-02T00:00:00Z',
        type: 'heart_rate',
      });
      expect(found.map(({ id }) => id).sort()).toEqual(['kept', 'marked-as-dose']);
      // Work that names an ID without a kind stops only when no record of that ID is kept.
      expect(await markedDeletedIds(database, ['marked', 'marked-as-dose', 'kept'])).toEqual([
        'marked',
      ]);
    } finally {
      close();
    }
  },
);
