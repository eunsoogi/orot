import { STORAGE_TABLES } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { setupDailyReportPending } from '../dailyReportPendingSchema';

const { table } = STORAGE_TABLES.health_observation;

test('a report that an earlier app left waiting keeps its text when a record changes', () =>
  withMigratedDatabase(async ({ database }) => {
    await database.transaction(setupDailyReportPending);
    // The earlier app erased the text with triggers over the records it cited.
    await database.execute(
      'CREATE TABLE daily_report_pending_sources (run_id TEXT NOT NULL REFERENCES daily_report_pending(run_id) ON DELETE CASCADE, record_kind TEXT NOT NULL, local_id TEXT NOT NULL, revision TEXT NOT NULL)',
    );
    for (const event of ['UPDATE', 'DELETE'])
      await database.execute(`CREATE TRIGGER daily_pending_${table}_${event.toLowerCase()}
        AFTER ${event} ON ${table} BEGIN
        UPDATE daily_report_pending SET candidate_json = NULL WHERE run_id IN
          (SELECT run_id FROM daily_report_pending_sources WHERE local_id = OLD.id); END`);
    await database.execute(
      `INSERT INTO ${table}(id, effective_at, recorded_at, ingested_at, payload_json) VALUES ('synthetic-row', '2035-01-01T00:00:00Z', '2035-01-01T00:00:00Z', '2035-01-01T00:00:00Z', '{}')`,
    );
    await database.execute(
      "INSERT INTO daily_report_pending VALUES ('run', 'identity', 'synthetic pending text', '{}')",
    );
    await database.execute(
      "INSERT INTO daily_report_pending_sources VALUES ('run', 'health_observation', 'synthetic-row', 'revision')",
    );
    await database.transaction(setupDailyReportPending);
    await database.execute(
      `UPDATE ${table} SET payload_json = '{"changed":true}' WHERE id = 'synthetic-row'`,
    );
    await database.execute(`DELETE FROM ${table} WHERE id = 'synthetic-row'`);
    expect(
      (
        await database.execute(
          "SELECT candidate_json FROM daily_report_pending WHERE run_id = 'run'",
        )
      ).rows[0]?.candidate_json,
    ).toBe('synthetic pending text');
  }));
