import type { SqlExecutor } from '@orot/storage';
import type { ConversationArtifact } from './conversationArtifactTypes';

/** An answer is saved only together with its own completion. */
export async function assertCompletionLink(
  tx: SqlExecutor,
  { id, sessionId }: ConversationArtifact,
) {
  const completion = await tx.execute(
    'SELECT 1 FROM conversation_completions WHERE request_id = ? AND session_id = ? AND message_id = ?',
    [id, sessionId, id],
  );
  if (!completion.rows.length)
    throw new Error('Conversation completion ownership changed.');
}
