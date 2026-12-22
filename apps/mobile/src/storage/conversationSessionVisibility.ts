import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  bindConversationRequestHide,
  readOwnedHideGeneration,
  readOriginalRequestAdmission,
  type ConversationRequestHideOperation,
  type ConversationRequestAdmission,
} from './conversationRequestAdmission';
import {
  abandonOriginalHideRequest,
  takeConversationHideRollback,
} from './conversationHideRollback';
import { createHideOwnedConversationSession } from './hideOwnedConversationSession';
import { notifyConversationVisibilityChanged } from './conversationVisibilityEvents';
import { protectedDatabaseOwnerIdentity } from './protectedReadEpoch';
import { drainVisitQuestionRemovals } from './visitQuestionRemovalLog';
import { listConversationSessionPage } from './conversationSessionPages';
import { readCommittedScreen } from './committedScreenRead';
import {
  readConversationSessionTitles,
  type SavedSessionTitle,
} from './conversationSessionTitles';
import { isConversationPhotoSourceId } from '../ragConversation/conversationSubmittedInput';

// Match the native deletion fence. Completed claims keep the ownership ban.
const pendingPhotoClaim = `p.pending = 1
  AND EXISTS (SELECT 1 FROM conversation_request_removed_sources m WHERE m.id = p.source_id)
  AND NOT EXISTS (SELECT 1 FROM source_records d WHERE d.id = p.source_id)
  AND NOT EXISTS (SELECT 1 FROM conversation_request_sources x WHERE x.source_id = p.source_id)`;
/** Hide immediately from discovery while keeping one recoverable undo until finalization. */
export function createConversationSessionVisibility(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  return {
    bindHideRequest(
      receipt: ConversationRequestAdmission,
      signal: AbortSignal,
      current: () => boolean,
    ) {
      const operation = bindConversationRequestHide(
        database,
        receipt,
        signal,
        current,
      );
      if (!operation) return;
      const generation = readOwnedHideGeneration(database, operation);
      return generation === undefined ? undefined : { operation, generation };
    },
    async abandonInitialHide(receipt: ConversationRequestAdmission) {
      const original = readOriginalRequestAdmission(database, receipt);
      return original ? abandonOriginalHideRequest(database, original) : false;
    },
    takeHideRollback(operation: ConversationRequestHideOperation) {
      return takeConversationHideRollback(database, operation);
    },
    /** `displayOnly` reads the last committed version without waiting for a
     * running write. Only opening a saved conversation may use it: its first
     * page proves the version again. A send or a save waits on the writer. */
    async activeSessionVersion(id: string, displayOnly = false) {
      await ensure();
      const read = (source: SqlDatabase) =>
        source.execute(
          'SELECT s.version FROM conversation_artifact_sessions s JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation WHERE s.id = ? AND s.hidden = 0',
          [id],
        );
      const result = displayOnly
        ? await readCommittedScreen(database, read, 'one')
        : await read(database);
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
      return readCommittedScreen(database, async reader => {
        let page!: Awaited<ReturnType<typeof listConversationSessionPage>>;
        let titles!: Awaited<ReturnType<typeof readConversationSessionTitles>>;
        // One read: each row's title belongs to the version it is listed with.
        await reader.transaction(async tx => {
          page = await listConversationSessionPage(tx, cursor, limit);
          titles = await readConversationSessionTitles(tx, page.items);
        });
        return {
          ...page,
          items: page.items.map(
            (item): typeof item & { readonly title?: SavedSessionTitle } => {
              const title = titles.get(item.id);
              return title ? { ...item, title } : item;
            },
          ),
        };
      });
    },
    async readSessionTitles(
      sessions: readonly { readonly id: string; readonly version: number }[],
    ) {
      if (sessions.length > 50)
        throw new RangeError('Invalid conversation title request.');
      await ensure();
      return readCommittedScreen(database, async reader => {
        let titles!: Awaited<ReturnType<typeof readConversationSessionTitles>>;
        await reader.transaction(async tx => {
          titles = await readConversationSessionTitles(tx, sessions);
        });
        return titles;
      });
    },
    hideSession: createHideOwnedConversationSession(database, ensure),
    async undoHiddenSession(
      id: string,
      expectedVersion: number,
      expectedGeneration?: number,
    ) {
      if (
        !Number.isSafeInteger(expectedVersion) ||
        expectedVersion < 1 ||
        expectedVersion >= Number.MAX_SAFE_INTEGER
      )
        throw new Error('Conversation session version is invalid.');
      await ensure();
      await database.transaction(async tx => {
        const result = await tx.execute(
          'SELECT s.id FROM conversation_artifact_sessions s JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation WHERE s.id = ? AND s.hidden = 1 AND s.version = ? AND g.generation = COALESCE(?, g.generation)',
          [id, expectedVersion, expectedGeneration ?? null],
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
      notifyConversationVisibilityChanged(
        id,
        'restored',
        protectedDatabaseOwnerIdentity(database),
      );
      return expectedVersion + 1;
    },
    /** Null means the exact hidden revision was absent. An empty list means no files were claimed. */
    async finalizeHiddenSession(
      id: string,
      version: number,
      generation?: number,
    ): Promise<string[] | null> {
      await ensure();
      let sources: string[] | null = null;
      await database.transaction(async tx => {
        sources = await finalizeHiddenConversation(tx, id, version, generation);
      });
      // The hidden conversation was already announced. Its removal leaves saved
      // questions as they are, except those a storage trigger still removes.
      if (sources) drainVisitQuestionRemovals();
      return sources;
    },
    async pendingHiddenSessionPhotoCleanup() {
      await ensure();
      const result = await database.execute(
        `SELECT p.source_id FROM conversation_session_photo_cleanup p WHERE ${pendingPhotoClaim}`,
      );
      return result.rows.map(row => {
        if (!isConversationPhotoSourceId(row.source_id))
          throw new Error('Invalid photo cleanup identity.');
        return row.source_id;
      });
    },
    async completeHiddenSessionPhotoCleanup(sourceId: string) {
      if (!isConversationPhotoSourceId(sourceId))
        throw new Error('Invalid photo cleanup identity.');
      await ensure();
      await database.execute(
        `UPDATE conversation_session_photo_cleanup AS p SET pending = 0 WHERE p.source_id = ? AND ${pendingPhotoClaim}`,
        [sourceId],
      );
    },
  };
}

/** Fence only an app-owned request copy with no neighbor or independent catalog owner. */
async function finalizeHiddenConversation(
  tx: SqlExecutor,
  id: string,
  version: number,
  generation?: number,
) {
  const found = await tx.execute(
    'SELECT s.id FROM conversation_artifact_sessions s JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation WHERE s.id = ? AND s.hidden = 1 AND s.version = ? AND g.generation = COALESCE(?, g.generation)',
    [id, version, generation ?? null],
  );
  if (!found.rows.length) return null;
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
  const ids: string[] = [];
  for (const row of sources.rows) {
    if (!isConversationPhotoSourceId(row.source_id))
      throw new Error('Invalid photo source.');
    ids.push(row.source_id);
  }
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
