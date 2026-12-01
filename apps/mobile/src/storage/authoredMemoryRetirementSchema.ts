import type { SqlExecutor } from '@orot/storage';
import { exactMemoryMarker } from './agentMemoryDeletionMarkers';

export const authoredMemorySuppressionTable = 'authored_memory_retirement_v1';
const suppression = authoredMemorySuppressionTable;
const sourceCleanup = 'authored_memory_retirement_original_deleted';

/** Migrate once on the exact keyed native-primary setup, never during browsing
 * or memory writes. The versioned table and both fences commit together. */
export async function installAuthoredMemoryRetirement(tx: SqlExecutor) {
  const ready = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
    [suppression],
  );
  if (ready.rows.length === 1)
    return installAuthoredMemoryRetirementCleanup(tx);
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS typed_deletion_markers (marker_table TEXT NOT NULL, source_id TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY (marker_table, source_id, kind))',
  );
  await tx.execute(
    `CREATE TABLE ${suppression} (source_id TEXT NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY(source_id, created_at))`,
  );
  await tx.execute('DROP TRIGGER IF EXISTS user_statement_memory_removed');
  await tx.execute(`CREATE TRIGGER user_statement_memory_removed AFTER DELETE ON agent_memory_records
    WHEN json_extract(OLD.record_json, '$.meta.provenance.reviewState') = 'user_stated'
      AND NOT EXISTS (SELECT 1 FROM typed_deletion_markers WHERE ${exactMemoryMarker} AND source_id = OLD.id)
    BEGIN INSERT OR IGNORE INTO agent_memory_removed_sources (source_id) VALUES (OLD.id); END`);
  // The trigger has no dependency on a lazily created Conversation table. The
  // source ID is immutable. Do not let edited source-date metadata evade it.
  for (const event of ['INSERT', 'UPDATE OF record_json'] as const) {
    const action = event === 'INSERT' ? 'insert' : 'update';
    await tx.execute(`CREATE TRIGGER authored_memory_retired_${action} BEFORE ${event} ON agent_memory_records
      WHEN json_extract(NEW.record_json, '$.meta.provenance.reviewState') = 'user_stated'
        AND EXISTS (
          SELECT 1 FROM ${suppression} m
          JOIN json_each(NEW.record_json, '$.meta.provenance.sourceReferences') r
          WHERE json_extract(r.value, '$.kind') = 'conversation_user_statement'
            AND json_extract(r.value, '$.id') = m.source_id
        )
      BEGIN SELECT RAISE(ABORT, 'Authored memory source is retired.'); END`);
  }
  await installAuthoredMemoryRetirementCleanup(tx);
}

export async function authoredRetirementCleanupReady(tx: SqlExecutor) {
  return (
    (
      await tx.execute(
        "SELECT 1 FROM sqlite_master WHERE type='trigger' AND name=?",
        [sourceCleanup],
      )
    ).rows.length === 1
  );
}

/** Old archives exist before the primary upgrade; on a fresh database the
 * archive is installed later. Cleanup must work even when foreign keys are off. */
export async function installAuthoredMemoryRetirementCleanup(tx: SqlExecutor) {
  if (await authoredRetirementCleanupReady(tx)) return;
  const { rows } = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name IN (?, 'conversation_artifacts')",
    [suppression],
  );
  if (rows.length !== 2) return;
  await tx.execute(
    `CREATE TRIGGER ${sourceCleanup} AFTER DELETE ON conversation_artifacts BEGIN
      DELETE FROM ${suppression} WHERE source_id=OLD.id;
    END`,
  );
}
