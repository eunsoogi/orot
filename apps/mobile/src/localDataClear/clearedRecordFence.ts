import type { SqlExecutor } from '@orot/storage';

const fence = 'cleared_local_records';
const refusal = 'The record belongs to deleted local data.';

/** Tables a slow operation may still write to after a clear, and the column
 * that holds the record. Health samples, medication data and appointments are
 * absent: an import may bring back the same identity right after the clear. */
const guarded: Readonly<Record<string, string>> = {
  agent_memory_records: 'record_json',
  encounters: 'payload_json',
  evidence_spans: 'payload_json',
  manual_history_entries: 'payload_json',
  source_records: 'payload_json',
  symptom_entries: 'payload_json',
  transcript_segments: 'payload_json',
  visit_briefs: 'payload_json',
  visit_question_records: 'payload_json',
  visit_questions: 'payload_json',
};

/**
 * Refuses, until the app closes, a new row that is or cites a record the
 * clear removes, so an operation that began before the clear cannot bring its
 * data back. The identities live only in this connection's memory; nothing on
 * disk says what was removed.
 *
 * Call inside the clear's transaction, before the rows are deleted.
 */
export async function fenceClearedRecords(
  transaction: SqlExecutor,
  unsavedIds: readonly string[] = [],
) {
  await transaction.execute(
    `CREATE TEMP TABLE IF NOT EXISTS ${fence} (id TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID`,
  );
  const present = await transaction.execute(
    "SELECT name FROM main.sqlite_master WHERE type = 'table' AND name IN (SELECT value FROM json_each(?))",
    [
      JSON.stringify([
        ...Object.keys(guarded),
        'conversation_artifact_sessions',
      ]),
    ],
  );
  for (const row of present.rows) {
    const table = String(row.name);
    const imported =
      table === 'source_records'
        ? " WHERE json_extract(payload_json, '$.sourceKind') IS NOT 'device_export'"
        : '';
    await transaction.execute(
      `INSERT OR IGNORE INTO temp.${fence} (id) SELECT id FROM main.${table}${imported}`,
    );
    // Memory cites a transcript by the identity its segments share.
    if (table === 'transcript_segments')
      await transaction.execute(
        `INSERT OR IGNORE INTO temp.${fence} (id)
         SELECT DISTINCT json_extract(payload_json, '$.transcriptId') FROM main.${table}
         WHERE json_extract(payload_json, '$.transcriptId') IS NOT NULL`,
      );
    const column = guarded[table];
    if (!column) continue;
    await transaction.execute(
      `CREATE TEMP TRIGGER IF NOT EXISTS ${fence}_${table}
       BEFORE INSERT ON main.${table}
       WHEN EXISTS (SELECT 1 FROM ${fence} WHERE id = NEW.id)
         OR EXISTS (SELECT 1 FROM json_tree(NEW.${column}) AS part JOIN ${fence} ON ${fence}.id = part.atom)
       BEGIN SELECT RAISE(ABORT, '${refusal}'); END`,
    );
  }
  await transaction.execute(
    `INSERT OR IGNORE INTO temp.${fence} (id) SELECT value FROM json_each(?)`,
    [JSON.stringify(unsavedIds)],
  );
}

/** The search index stores referenced IDs in a composite map, not JSON records.
 * Check the same connection-local fence inside its write transaction, even
 * when the index schema did not exist yet at the time of the clear. */
export async function assertUnclearedRecordReferences(
  transaction: SqlExecutor,
  ids: readonly string[],
) {
  const present = await transaction.execute(
    "SELECT 1 FROM sqlite_temp_master WHERE type = 'table' AND name = ?",
    [fence],
  );
  if (!present.rows.length) return;
  const blocked = await transaction.execute(
    `SELECT 1 FROM temp.${fence} WHERE id IN (SELECT value FROM json_each(?)) LIMIT 1`,
    [JSON.stringify(ids)],
  );
  if (blocked.rows.length) throw new Error(refusal);
}
