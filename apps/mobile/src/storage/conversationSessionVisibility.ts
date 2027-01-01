import type { SqlDatabase } from '@orot/storage';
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
import { createRemoveOwnedConversationSession } from './removeOwnedConversationSession';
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
/** The selected archive owns list visibility and final removal. */
export function createConversationSessionVisibility(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  ownsDatabase: () => boolean = () => true,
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
    removeOwnedSession: createRemoveOwnedConversationSession(
      database,
      ensure,
      ownsDatabase,
    ),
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
