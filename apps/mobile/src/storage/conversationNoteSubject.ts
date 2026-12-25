import type { ManualHistoryEntry } from '@orot/domain';
import type { SqlExecutor } from '@orot/storage';
import { noteSubject } from '../memory/noteSubject';
import { localNoteRange } from './conversationNoteSources';

/** Current notes saved from conversation that are about the same subject. */
export async function notesOnSameSubject(
  tx: SqlExecutor,
  entry: Pick<ManualHistoryEntry, 'id' | 'details'>,
): Promise<{ id: string; recordedAt: string }[]> {
  const subject = noteSubject(entry.details);
  const { rows } = await tx.execute(
    `SELECT e.id, e.recorded_at, json_extract(e.payload_json, '$.details') AS details
     FROM manual_history_entries e
     WHERE ${localNoteRange('e')} AND e.entry_kind = 'note' AND e.id <> ?
       AND NOT EXISTS (
         SELECT 1 FROM manual_history_entries n WHERE n.supersedes_id = e.id
       )`,
    [entry.id],
  );
  return rows
    .filter(
      row =>
        typeof row.details === 'string' && noteSubject(row.details) === subject,
    )
    .map(row => ({ id: String(row.id), recordedAt: String(row.recorded_at) }));
}

/** A newer statement replaces the older notes on its subject, in whichever
 * conversation they were said. The older notes are removed with their corrected
 * versions rather than superseded: a lineage would tie the new note to the old
 * conversation, and deleting that conversation would then delete the new note.
 * Triggers retire the memory made from a removed note. Receipts stay, so the
 * old request cannot write its note again. Only the subject of the note being
 * saved is touched; other stored repeats stay as they are. */
export async function replaceOlderNotes(
  tx: SqlExecutor,
  entry: Pick<ManualHistoryEntry, 'id' | 'details'>,
): Promise<boolean> {
  const older = await notesOnSameSubject(tx, entry);
  for (const { id } of older)
    await tx.execute(
      `DELETE FROM manual_history_entries WHERE id IN (
         WITH RECURSIVE versions(id) AS (
           VALUES (?)
           UNION
           SELECT h.supersedes_id FROM manual_history_entries h
             JOIN versions ON h.id = versions.id
           WHERE h.supersedes_id IS NOT NULL
         ) SELECT id FROM versions
       )`,
      [id],
    );
  return older.length > 0;
}
