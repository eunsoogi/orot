import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { notifyConversationVisibilityChanged } from './conversationVisibilityEvents';
import { listConversationSessionPage } from './conversationSessionPages';
import { hasConversationPhotoUndo } from './conversationPhotoUndoProtection';
import { isConversationPhotoSourceId } from '../ragConversation/conversationSubmittedInput';

/** Hide immediately from discovery while keeping one recoverable undo until finalization. */
export function createConversationSessionVisibility(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  return {
    async activeSessionVersion(id: string) {
      await ensure();
      const result = await database.execute(
        'SELECT s.version FROM conversation_artifact_sessions s JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation WHERE s.id = ? AND s.hidden = 0',
        [id],
      );
      if (!result.rows.length) return null;
      const version = result.rows[0]?.version;
      if (
        typeof version !== 'number' ||
        !Number.isSafeInteger(version) ||
        version < 0
      )
        throw new Error('Conversation session state is invalid.');
      return version;
    },
    async listSessions(
      cursor?: { readonly updatedAt: string; readonly id: string },
      limit = 50,
    ) {
      await ensure();
      return listConversationSessionPage(database, cursor, limit);
    },
    async hideSession(id: string, expectedVersion = 0) {
      if (
        !Number.isSafeInteger(expectedVersion) ||
        expectedVersion < 0 ||
        expectedVersion >= Number.MAX_SAFE_INTEGER
      )
        throw new Error('Conversation session version is invalid.');
      await ensure();
      let version: number | null = null;
      let changed = false;
      await database.transaction(async tx => {
        const session = await tx.execute(
          'SELECT hidden, version FROM conversation_artifact_sessions WHERE id = ?',
          [id],
        );
        if (!session.rows.length) {
          // A late asynchronous create cannot revive an already deleted session.
          await tx.execute(
            'INSERT OR IGNORE INTO conversation_artifact_removed_sessions (id) VALUES (?)',
            [id],
          );
          return;
        }
        const row = session.rows[0]!;
        if (
          typeof row.version !== 'number' ||
          !Number.isSafeInteger(row.version) ||
          row.version < 0 ||
          (row.hidden !== 0 && row.hidden !== 1) ||
          (row.hidden === 0 && row.version !== expectedVersion) ||
          (row.hidden === 1 && row.version !== expectedVersion + 1)
        )
          throw new Error('Conversation session state is invalid.');
        version = row.hidden === 1 ? row.version : row.version + 1;
        if (row.hidden === 0) {
          await tx.execute(
            'UPDATE conversation_artifact_sessions SET hidden = 1, version = ? WHERE id = ?',
            [version, id],
          );
          changed = true;
        }
      });
      if (changed) notifyConversationVisibilityChanged();
      return version;
    },
    async undoHiddenSession(id: string, expectedVersion: number) {
      if (
        !Number.isSafeInteger(expectedVersion) ||
        expectedVersion < 1 ||
        expectedVersion >= Number.MAX_SAFE_INTEGER
      )
        throw new Error('Conversation session version is invalid.');
      await ensure();
      await database.transaction(async tx => {
        const result = await tx.execute(
          'SELECT s.id FROM conversation_artifact_sessions s JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation WHERE s.id = ? AND s.hidden = 1 AND s.version = ?',
          [id, expectedVersion],
        );
        if (!result.rows.length)
          throw new Error('The deleted conversation is no longer recoverable.');
        // Each output is revalidated by read before any content or source link is returned.
        await tx.execute(
          'UPDATE conversation_artifact_sessions SET hidden = 0, version = version + 1 WHERE id = ?',
          [id],
        );
        // Undo may restore protected inputs, but never resumes an earlier provider request.
        await tx.execute(
          "UPDATE conversation_requests SET session_version = ?, status = CASE WHEN status = 'active' THEN 'interrupted' ELSE status END WHERE session_id = ? AND session_version = ?",
          [expectedVersion + 1, id, expectedVersion - 1],
        );
      });
      notifyConversationVisibilityChanged();
      return expectedVersion + 1;
    },
    /** Reap only abandoned exact versions; a process-owned Undo keeps its rows and files. */
    async finalizeHiddenSessions() {
      await ensure();
      await database.transaction(async tx => {
        const sessions = await tx.execute(
          'SELECT s.id, s.version FROM conversation_artifact_sessions s JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation WHERE s.hidden = 1',
        );
        for (const row of sessions.rows) {
          if (
            typeof row.id !== 'string' ||
            typeof row.version !== 'number' ||
            !Number.isSafeInteger(row.version) ||
            row.version < 1
          )
            throw new Error('Invalid hidden conversation identity.');
          if (!hasConversationPhotoUndo(row.id, row.version))
            await finalizeHiddenConversation(tx, row.id, row.version, true);
        }
      });
    },
    async finalizeHiddenSession(id: string, version: number) {
      await ensure();
      let sources: string[] = [];
      await database.transaction(async tx => {
        sources = await finalizeHiddenConversation(tx, id, version);
      });
      return sources;
    },
    async pendingHiddenSessionPhotoCleanup() {
      await ensure();
      const result = await database.execute(
        'SELECT p.source_id FROM conversation_session_photo_cleanup p WHERE p.pending = 1 AND NOT EXISTS (SELECT 1 FROM source_records d WHERE d.id = p.source_id) AND NOT EXISTS (SELECT 1 FROM conversation_request_sources x WHERE x.source_id = p.source_id)',
      );
      return result.rows.map(row => {
        if (!isConversationPhotoSourceId(row.source_id))
          throw new Error('Invalid photo cleanup identity.');
        return row.source_id;
      });
    },
    async acknowledgeHiddenSessionPhotoCleanup(id: string) {
      if (!isConversationPhotoSourceId(id))
        throw new Error('Invalid photo cleanup identity.');
      await ensure();
      await database.execute(
        'UPDATE conversation_session_photo_cleanup SET pending = 0 WHERE source_id = ? AND pending = 1',
        [id],
      );
    },
  };
}

/** Fence only an app-owned request copy with no neighbor or independent catalog owner. */
async function finalizeHiddenConversation(
  tx: SqlExecutor,
  id: string,
  version: number,
  skipLiveUndo = false,
) {
  const found = await tx.execute(
    'SELECT s.id FROM conversation_artifact_sessions s JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation WHERE s.id = ? AND s.hidden = 1 AND s.version = ?',
    [id, version],
  );
  if (
    !found.rows.length ||
    (skipLiveUndo && hasConversationPhotoUndo(id, version))
  )
    return [];
  const sources = await tx.execute(
    `SELECT DISTINCT x.source_id FROM conversation_request_sources x
     JOIN conversation_requests r ON r.id = x.request_id
     WHERE r.session_id = ?
       AND NOT EXISTS (SELECT 1 FROM source_records d WHERE d.id = x.source_id)
       AND NOT EXISTS (SELECT 1 FROM conversation_request_sources linked
         JOIN conversation_requests other ON other.id = linked.request_id
         WHERE linked.source_id = x.source_id AND other.session_id <> r.session_id)`,
    [id],
  );
  if (skipLiveUndo && hasConversationPhotoUndo(id, version)) return [];
  const ids = sources.rows.map(row => {
    if (!isConversationPhotoSourceId(row.source_id))
      throw new Error('Invalid photo source.');
    return row.source_id;
  });
  for (const sourceId of ids) {
    await tx.execute(
      'INSERT OR IGNORE INTO conversation_request_removed_sources (id) VALUES (?)',
      [sourceId],
    );
    await tx.execute(
      'INSERT OR IGNORE INTO conversation_session_photo_cleanup (source_id, pending) VALUES (?, 1)',
      [sourceId],
    );
  }
  await tx.execute(
    'DELETE FROM conversation_artifact_sessions WHERE id = ? AND hidden = 1 AND version = ?',
    [id, version],
  );
  return ids;
}
