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

/** The canonical installer creates the intent table before the startup scan.
 * Both the scan and the actual removal check the same typed row and fence. */
export const confirmedLegacySymptomSelect = `SELECT p.id AS id, 'symptom_entry' AS source_kind
  FROM ${legacySymptomPendingTable} p
  JOIN legacy_symptom_deleted d ON d.id = p.id
  JOIN symptom_entries s ON s.id = p.id
  WHERE (?1 IS NULL OR p.id = ?1)`;

export async function readConfirmedLegacySymptomIds(
  sql: SqlExecutor,
  id: string,
): Promise<string[]> {
  const { rows } = await sql.execute(confirmedLegacySymptomSelect, [id]);
  return rows.map(row => {
    if (typeof row.id !== 'string')
      throw new Error('A deletion identifier is invalid.');
    return row.id;
  });
}
