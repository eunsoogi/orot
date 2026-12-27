import type { SqlExecutor } from '@orot/storage';

export const legacySymptomPendingTable = 'legacy_symptom_deletion_pending';

/** Durable intents of interrupted legacy symptom deletions. */
export async function setupLegacySymptomPending(sql: SqlExecutor) {
  await sql.execute(
    `CREATE TABLE IF NOT EXISTS ${legacySymptomPendingTable} (id TEXT PRIMARY KEY NOT NULL)`,
  );
  // Other supported deletion paths must not leave a stale intent for a later record.
  await sql.execute(
    `CREATE TRIGGER IF NOT EXISTS legacy_symptom_pending_source_deleted AFTER DELETE ON symptom_entries BEGIN DELETE FROM ${legacySymptomPendingTable} WHERE id = OLD.id; END`,
  );
}
