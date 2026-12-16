import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  readRecentCatalogMutationReceipt,
  setupRecentCatalogMutationReceipt,
} from '../recentCatalogMutationReceipt';

test('a HealthKit row and unrelated typed deletion do not invalidate recent catalogs', async () => {
  const f = openSqliteTestDatabase(':memory:');
  const { database } = f;
  try {
    for (const sql of [
      'CREATE TABLE health_observations (id TEXT PRIMARY KEY)',
      'CREATE TABLE source_records (id TEXT PRIMARY KEY, payload_json TEXT)',
      'CREATE TABLE source_deletion_tombstones (source_id TEXT PRIMARY KEY)',
      'CREATE TABLE visit_questions (id TEXT PRIMARY KEY)',
      'CREATE TABLE agent_memory_records (id TEXT PRIMARY KEY)',
    ])
      await database.execute(sql);
    await database.transaction(setupRecentCatalogMutationReceipt);
    const before = await readRecentCatalogMutationReceipt(database);
    expect(before).toMatchObject({ revision: 0 });
    await database.transaction(async tx => {
      await tx.execute(
        "INSERT INTO health_observations VALUES ('synthetic-health')",
      );
      await tx.execute(
        "DELETE FROM health_observations WHERE id='synthetic-health'",
      );
      await tx.execute(
        "INSERT INTO source_deletion_tombstones VALUES ('synthetic-health')",
      );
      expect(await readRecentCatalogMutationReceipt(tx)).toEqual(before);
    });
    expect(await readRecentCatalogMutationReceipt(database)).toEqual(before);
    await database.transaction(async tx => {
      await tx.execute("INSERT INTO visit_questions VALUES ('visit')");
      await tx.execute("INSERT INTO agent_memory_records VALUES ('memory')");
      await tx.execute("DELETE FROM visit_questions WHERE id='visit'");
      expect(await readRecentCatalogMutationReceipt(tx)).toMatchObject({
        revision: 3,
      });
    });
    await database.execute(
      'CREATE TABLE daily_report_heads (id TEXT PRIMARY KEY)',
    );
    expect(await readRecentCatalogMutationReceipt(database)).toBeUndefined();
  } finally {
    f.close();
  }
});
