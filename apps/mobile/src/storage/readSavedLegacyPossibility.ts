import type { SqlDatabase } from '@orot/storage';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import type { ConversationArtifact } from './conversationArtifactTypes';
import type { createConversationArtifactStorage } from './conversationArtifactStorage';
import { readWithdrawnSourceIds } from './conversationSourceWithdrawals';
import { savedReportAccessWithdrawn } from './savedReportDisplayAccess';

/** An older Disease Possibility answer has no typed original, so Records shows
 * the row that the restored Conversation shows. Hide, deletion and a removed
 * parent still close it; editing a source does not. A withdrawn source also
 * closes it: that marker means the source was deleted, or was written before
 * an edit could be told apart from a deletion. */
export async function readSavedLegacyPossibility(
  database: SqlDatabase,
  storage: Pick<
    ReturnType<typeof createConversationArtifactStorage>,
    'readSessionPresentationMany'
  >,
  lease: { readonly sessionId: string; readonly sessionVersion: number },
  id: string,
): Promise<ConversationArtifact | null> {
  const [shown] = await storage.readSessionPresentationMany(
    lease.sessionId,
    lease.sessionVersion,
    [id],
  );
  if (shown?.status !== 'complete') return null;
  const read: { saved: ConversationArtifact | null } = { saved: null };
  await database.transaction(async tx => {
    if (await savedReportAccessWithdrawn(tx, id)) return;
    if ((await readWithdrawnSourceIds(tx, [id])).has(id)) return;
    const { rows } = await tx.execute(
      'SELECT result_json FROM conversation_artifacts WHERE id = ? AND session_id = ?',
      [id, lease.sessionId],
    );
    const saved = decodeConversationArtifact(rows[0]?.result_json);
    if (saved?.answer === shown.answer) read.saved = saved;
  });
  return read.saved;
}
