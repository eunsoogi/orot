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
    'INSERT OR REPLACE INTO conversation_visit_result_digests (artifact_id, digest) VALUES (?, ?)',
    [artifactId, fingerprintText(serialized)],
  );
}

/** Populate the derived digest on demand for pre-existing rows without altering conversation_artifacts.result_json. */
export async function cacheConversationVisitResultDigest(
  tx: SqlExecutor,
  artifactId: string,
  digest: string,
) {
  await tx.execute(
    'INSERT OR IGNORE INTO conversation_visit_result_digests (artifact_id, digest) VALUES (?, ?)',
    [artifactId, digest],
  );
}
