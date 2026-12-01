import type { SqlDatabase } from '@orot/storage';
import { ownedDirectPhotoSession } from './conversationDirectPhotoReplies';

export const storedPhotoReplyID = /^photo-reply:[0-9a-f]{32}$/;
const notDeleted = `NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = p.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents d WHERE d.id = p.id)`;

export function createConversationStoredPhotoLinks(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  return {
    async ownsStoredPhotoReply(
      sessionId: string,
      version: number,
      reply: string,
    ) {
      if (!storedPhotoReplyID.test(reply)) return false;
      await ensure();
      const { rows } = await database.execute(
        `SELECT p.id FROM conversation_direct_photo_replies p
         JOIN (${ownedDirectPhotoSession}) s ON s.id = p.session_id
         WHERE p.id = ? AND ${notDeleted}`,
        [sessionId, version, reply],
      );
      return rows.length === 1 && rows[0]?.id === reply;
    },
    async listStoredPhotoReplies() {
      await ensure();
      // Hidden sessions remain eligible for Undo. Permanent or invalid rows never retain a file.
      const { rows } = await database.execute(
        `SELECT p.id FROM conversation_direct_photo_replies p
         JOIN conversation_artifact_sessions s ON s.id = p.session_id
         JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
         WHERE ${notDeleted}
         AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions d WHERE d.id = s.id)`,
      );
      return rows.flatMap(({ id }) =>
        typeof id === 'string' && storedPhotoReplyID.test(id) ? [id] : [],
      );
    },
  };
}
