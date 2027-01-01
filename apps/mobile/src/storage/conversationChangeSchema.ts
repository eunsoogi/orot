import {
  autoLocalConversationMemoryIdPrefix as autoPrefix,
  type SqlExecutor,
} from '@orot/storage';
import { savedBookmarkId } from '../memory/savedBookmarkIds';
import type { SavedBookmarkKind } from './savedBookmarkIncarnations';
import { conversationMealPhotoCleanupTable } from './conversationMealPhotoCleanup';

const bookmarkPrefixes: Record<SavedBookmarkKind, string> = {
  daily: savedBookmarkId('report', ''),
  health_summary: savedBookmarkId('report', ''),
  health_summary_section: savedBookmarkId('health_summary_section', ''),
  disease_possibilities: savedBookmarkId('disease_possibilities', ''),
  conversation_disease_possibilities: savedBookmarkId(
    'conversation_disease_possibilities',
    '',
  ),
  visit_questions: savedBookmarkId('visit_questions', ''),
  conversation_answer: savedBookmarkId('answer', ''),
};

/** A memory that the AI kept on its own goes with the message it comes from. A
 * memory that the person asked for stays in the list and leaves AI use. */
const removeKeptOnItsOwn = (of: string) =>
  `DELETE FROM manual_history_entries WHERE id IN (
     WITH RECURSIVE related(id) AS (
       SELECT entry_id FROM conversation_change_sources
         WHERE ${of} AND substr(entry_id, 1, ${autoPrefix.length}) = '${autoPrefix}'
       UNION
       SELECT h.id FROM manual_history_entries h JOIN related r ON h.supersedes_id = r.id
         WHERE substr(h.id, 1, ${autoPrefix.length}) = '${autoPrefix}'
     ) SELECT id FROM related);`;

/** What the final deletion of a meal does (`mealDeletion.ts` in the storage
 * package), written for a trigger, which takes no WITH and no alias. */
const removeMarkedMeal = (id: string) =>
  `INSERT OR IGNORE INTO conversation_meal_photo_cleanup (photo_id)
     SELECT p.id FROM meal_photos p JOIN meal_entries m ON m.id = p.meal_id
     WHERE m.id = ${id} AND m.deleted_at IS NOT NULL;
   DELETE FROM meal_photo_exclusions WHERE EXISTS (
     SELECT 1 FROM meal_photos p JOIN meal_entries m ON m.id = p.meal_id
     WHERE m.id = ${id} AND m.deleted_at IS NOT NULL
       AND (p.asset_local_id = meal_photo_exclusions.asset_local_id OR p.content_hash = meal_photo_exclusions.content_hash)
       AND julianday(meal_photo_exclusions.excluded_at) < julianday(m.ingested_at))
     AND NOT EXISTS (
     SELECT 1 FROM meal_photos p WHERE p.meal_id <> ${id}
       AND (p.asset_local_id = meal_photo_exclusions.asset_local_id OR p.content_hash = meal_photo_exclusions.content_hash));
   DELETE FROM meal_entries WHERE id = ${id} AND deleted_at IS NOT NULL;`;

/** What the AI changed for the person, one row for each status line of an
 * answer. `copy_json` is the only place that holds the earlier text of a changed
 * or removed item. The app reads it for the undo and for the status line alone:
 * no list, search, lookup or export reads this table. */
export async function setupConversationChanges(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_changes (' +
      'id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL, ' +
      'request_id TEXT NOT NULL, position INTEGER NOT NULL, ' +
      "item TEXT NOT NULL CHECK(item IN ('memory', 'record')), " +
      "action TEXT NOT NULL CHECK(action IN ('save', 'change', 'forget')), " +
      "state TEXT NOT NULL CHECK(state IN ('done', 'failed', 'undone')), " +
      // Why nothing was changed, when the line says more than "failed".
      "reason TEXT CHECK(reason IN ('unclear', 'recording', 'document', 'health')), " +
      'item_kind TEXT, item_id TEXT, changed_at INTEGER NOT NULL, ' +
      'undoable INTEGER NOT NULL DEFAULT 0, undo_failed INTEGER NOT NULL DEFAULT 0, ' +
      'copy_json TEXT)',
  );
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS conversation_changes_request ON conversation_changes (request_id, position)',
  );
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS conversation_changes_item ON conversation_changes (item_id)',
  );
  // The message of the person that a memory or a record comes from. One message
  // can give several, so the receipt with one row for each request cannot hold it.
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_change_sources (' +
      'entry_id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL, ' +
      'request_id TEXT NOT NULL)',
  );
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS conversation_change_sources_session ON conversation_change_sources (session_id)',
  );
  const tables = new Set(
    (
      await tx.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    ).rows.map(row => row.name),
  );
  const close = 'undoable = 0, copy_json = NULL';
  // An item that changed again, also by the person, can no longer go back. The
  // line then opens the item as it is now, or nothing when the item is gone.
  const follow = (
    name: string,
    table: string,
    event: 'INSERT' | 'UPDATE' | 'DELETE',
    id: string,
    next: string,
  ) =>
    tables.has(table)
      ? tx.execute(
          `CREATE TRIGGER IF NOT EXISTS conversation_change_${name} AFTER ${event} ON ${table} BEGIN
             UPDATE conversation_changes SET ${close}, item_id = ${next} WHERE item_id = ${id}; END`,
        )
      : undefined;
  const notes = 'manual_history_entries';
  await follow('corrected', notes, 'INSERT', 'NEW.supersedes_id', 'NEW.id');
  await follow('removed', notes, 'DELETE', 'OLD.id', 'NULL');
  // The recording or the document that a line opens.
  await follow('source_removed', 'source_records', 'DELETE', 'OLD.id', 'NULL');
  for (const [name, table] of [
    ['symptom', 'symptom_entries'],
    ['appointment', 'appointments'],
    ['meal', 'meal_entries'],
  ] as const) {
    await follow(`${name}_updated`, table, 'UPDATE', 'NEW.id', 'NEW.id');
    await follow(`${name}_removed`, table, 'DELETE', 'OLD.id', 'NULL');
  }
  // The rows of a removed meal are its copy: they stay hidden until the undo is
  // over, and then go for good. A meal that came back is no longer marked.
  if (tables.has('meal_photo_exclusions')) {
    if (!tables.has(conversationMealPhotoCleanupTable)) {
      await tx.execute(
        'CREATE TABLE conversation_meal_photo_cleanup (photo_id TEXT PRIMARY KEY NOT NULL)',
      );
      for (const old of ['gone', 'closed'])
        await tx.execute(
          `DROP TRIGGER IF EXISTS conversation_change_meal_${old}`,
        );
    }
    for (const [name, event, over] of [
      [
        'closed',
        'UPDATE OF undoable',
        "NEW.undoable <> 1 AND NEW.state = 'done'",
      ],
      ['gone', 'DELETE', '1'],
    ] as const)
      await tx.execute(
        `CREATE TRIGGER IF NOT EXISTS conversation_change_meal_${name}
           AFTER ${event} ON conversation_changes
           WHEN OLD.item_kind = 'meal' AND OLD.action = 'forget' AND OLD.undoable = 1 AND ${over} BEGIN
           ${removeMarkedMeal('OLD.item_id')} END`,
      );
  }
  // Every removal of a kept answer or report steps this ledger.
  if (tables.has('saved_bookmark_incarnations'))
    await tx.execute(
      `CREATE TRIGGER IF NOT EXISTS conversation_change_kept_removed
         AFTER UPDATE ON saved_bookmark_incarnations BEGIN
         UPDATE conversation_changes SET ${close}, item_id = NULL
           WHERE item_kind = 'bookmark' AND item_id = (CASE NEW.kind
             ${Object.entries(bookmarkPrefixes)
               .map(([kind, prefix]) => `WHEN '${kind}' THEN '${prefix}'`)
               .join(' ')} END) || NEW.ref_id; END`,
    );
  if (tables.has('conversation_artifact_sessions')) {
    await tx.execute(
      `CREATE TRIGGER IF NOT EXISTS conversation_change_session_hidden
         AFTER UPDATE OF hidden ON conversation_artifact_sessions WHEN NEW.hidden <> 0 BEGIN
         UPDATE conversation_changes SET ${close} WHERE session_id = NEW.id; END`,
    );
    await tx.execute(
      `CREATE TRIGGER IF NOT EXISTS conversation_change_session_removed
         AFTER DELETE ON conversation_artifact_sessions BEGIN
         ${removeKeptOnItsOwn('session_id = OLD.id')}
         DELETE FROM conversation_changes WHERE session_id = OLD.id;
         DELETE FROM conversation_change_sources WHERE session_id = OLD.id; END`,
    );
  }
  // The question with its answer, or the call, was removed from the conversation.
  for (const [name, table] of [
    ['turn', 'conversation_artifacts'],
    ['call', 'conversation_voice_end_markers'],
  ] as const) {
    if (!tables.has(table)) continue;
    await tx.execute(
      `CREATE TRIGGER IF NOT EXISTS conversation_change_${name}_removed
         AFTER DELETE ON ${table} BEGIN
         ${removeKeptOnItsOwn('request_id = OLD.id')}
         DELETE FROM conversation_changes WHERE request_id = OLD.id;
         DELETE FROM conversation_change_sources WHERE request_id = OLD.id; END`,
    );
  }
}
