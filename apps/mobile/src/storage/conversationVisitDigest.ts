import type { SqlExecutor } from '@orot/storage';
import { fingerprintText } from '../aiFeatures/integration/evidenceUtils';

/** Maintain exact result_json digests in a derived SQLite table so passive archive
 * list reads never repeatedly hash large serialized Visit Questions turns, while
 * triggers invalidate the cached digest whenever result_json changes or is deleted. */
export async function setupConversationVisitResultDigests(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_visit_result_digests (artifact_id TEXT PRIMARY KEY NOT NULL, digest TEXT NOT NULL) WITHOUT ROWID',
  );
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS conversation_visit_result_digest_updated
    AFTER UPDATE OF result_json ON conversation_artifacts
    WHEN OLD.result_json IS NOT NEW.result_json
    BEGIN
      DELETE FROM conversation_visit_result_digests WHERE artifact_id = OLD.id;
    END`);
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS conversation_visit_result_digest_deleted
    AFTER DELETE ON conversation_artifacts
    BEGIN
      DELETE FROM conversation_visit_result_digests WHERE artifact_id = OLD.id;
    END`);
}

/** Persist the exact result_json digest in the same transaction as a newly written Visit Questions row. */
export async function storeConversationVisitResultDigest(
  tx: SqlExecutor,
  artifactId: string,
  serialized: string,
) {
  await tx.execute(
    // The derived digest has one identity. An ordinary upsert keeps native OLD/NEW
    // mutation accounting exact; implicit REPLACE deletes are not an update.
    `INSERT INTO conversation_visit_result_digests (artifact_id, digest) VALUES (?, ?)
     ON CONFLICT(artifact_id) DO UPDATE SET digest = excluded.digest`,
    [artifactId, fingerprintText(serialized)],
  );
}

/** Refresh derived digests inside a writer transaction after SQL partial candidate deletion
 * so subsequent read-only screen reads hit the warm digest without writing on the reader. */
export async function refreshConversationVisitResultDigests(
  tx: SqlExecutor,
  appointmentId: string,
) {
  const table = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_visit_result_digests'",
  );
  if (!table.rows.length) return;
  const rows = await tx.execute(
    `SELECT a.id, a.result_json FROM conversation_artifacts a
     LEFT JOIN conversation_visit_result_digests d ON d.artifact_id = a.id
     WHERE d.artifact_id IS NULL
       AND json_valid(a.result_json)
       AND json_extract(a.result_json, '$.visitQuestions.appointmentId') = ?`,
    [appointmentId],
  );
  for (const row of rows.rows) {
    if (typeof row.id === 'string' && typeof row.result_json === 'string')
      await storeConversationVisitResultDigest(tx, row.id, row.result_json);
  }
}
