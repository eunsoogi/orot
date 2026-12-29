import type { SqlExecutor } from '@orot/storage';

const table = 'conversation_artifact_sources';
const identity = 'conversation_artifact_source_identity';

/** Summary and Conversation may open first. Both own the same stored source
 * edges and their reverse lookup; an installed family incurs no schema DDL. */
export async function setupConversationArtifactSourceSchema(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    'SELECT type, name, tbl_name FROM main.sqlite_master WHERE name IN (?, ?)',
    [table, identity],
  );
  if (
    !rows.some(
      row =>
        row.type === 'table' && row.name === table && row.tbl_name === table,
    )
  )
    await tx.execute(
      'CREATE TABLE IF NOT EXISTS conversation_artifact_sources (artifact_id TEXT NOT NULL, record_kind TEXT NOT NULL, record_id TEXT NOT NULL, PRIMARY KEY (artifact_id, record_kind, record_id))',
    );
  // Closing a result asks who cites it. Without this, every link is read.
  // Keep the existing definition and behavior for already installed indexes.
  if (
    !rows.some(
      row =>
        row.type === 'index' && row.name === identity && row.tbl_name === table,
    )
  )
    await tx.execute(
      'CREATE INDEX IF NOT EXISTS conversation_artifact_source_identity ON conversation_artifact_sources (record_kind, record_id)',
    );
}
