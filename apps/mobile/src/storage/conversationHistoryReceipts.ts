import { createManualHistoryEntry } from '@orot/domain';
import {
  insertManualHistoryEntry,
  isLocalConversationMemoryId,
  readManualHistoryEntry,
  type SqlExecutor,
  type SqlTransaction,
} from '@orot/storage';
import { replaceOlderNotes } from './conversationNoteSubject';
import { enqueueManualHistoryMemory } from './userStatementMemoryJobs';

export async function setupConversationHistoryReceipts(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_history_receipts ' +
      '(request_id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL, entry_id TEXT NOT NULL, source_request_id TEXT NOT NULL)',
  );
  // Removing the source conversation removes private provenance; request identity tombstones
  // still prevent resurrection. Deleting only history keeps the receipt as a write fence.
  await tx.execute(
    'CREATE TRIGGER IF NOT EXISTS conversation_history_session_removed AFTER DELETE ON conversation_artifact_sessions BEGIN DELETE FROM conversation_history_receipts WHERE session_id = OLD.id; END',
  );
}

/** A receipt answers only while its entry still holds the same words. */
export async function requireUnchangedHistoryEntry(
  tx: SqlTransaction,
  id: string,
  details: string,
) {
  const entry = await readManualHistoryEntry(tx, id);
  if (!entry || entry.details !== details)
    throw new Error('Previously saved history was removed or changed.');
  // A corrected record remains in its lineage, but must not be reported as current.
  const newer = await tx.execute(
    'SELECT id FROM manual_history_entries WHERE supersedes_id = ? LIMIT 1',
    [id],
  );
  if (newer.rows.length)
    throw new Error('Previously saved history was corrected.');
}

/** Returns whether the save replaced an older note on the same subject. Health
 * history keeps every entry: it is a dated record, not one current note. */
export async function insertConversationHistoryNote(
  tx: SqlTransaction,
  id: string,
  details: string,
): Promise<boolean> {
  const entry = createManualHistoryEntry({
    id,
    kind: 'note',
    title: '대화에서 남긴 기억',
    details,
    // Relative/approximate dates stay verbatim, not silently normalized to today.
    effectiveDate: { status: 'unknown' },
    recordedAt: new Date().toISOString(),
  });
  const replaced =
    isLocalConversationMemoryId(id) && (await replaceOlderNotes(tx, entry));
  await insertManualHistoryEntry(tx, entry);
  await enqueueManualHistoryMemory(tx, id);
  return replaced;
}
