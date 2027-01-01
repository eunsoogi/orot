import type { SqlDatabase } from '@orot/storage';
import { readConversationGeneration } from './conversationGeneration';
import { deleteConversationSessionRows } from './conversationSessionDeletionRows';
import { notifyConversationVisibilityChanged } from './conversationVisibilityEvents';
import { protectedDatabaseOwnerIdentity } from './protectedReadEpoch';
import { drainVisitQuestionRemovals } from './visitQuestionRemovalLog';

/** Earlier releases left hidden conversations and their files on disk. The
 * admitted first-open owner now finalizes those exact rows, never a live one.
 * File claims survive interrupted native cleanup and are replayed separately. */
export async function finalizeLegacyHiddenConversations(
  database: SqlDatabase,
  verify: () => void = () => {},
) {
  verify();
  const pending = await database.execute(
    'SELECT 1 FROM conversation_artifact_sessions WHERE hidden = 1 LIMIT 1',
  );
  verify();
  if (!pending.rows.length) return [];
  const removed: string[] = [];
  await database.transaction(async tx => {
    verify();
    const generation = await readConversationGeneration(tx);
    const { rows } = await tx.execute(
      'SELECT id, version FROM conversation_artifact_sessions WHERE hidden = 1 AND generation = ?',
      [generation],
    );
    for (const row of rows) {
      verify();
      if (
        typeof row.id !== 'string' ||
        typeof row.version !== 'number' ||
        !Number.isSafeInteger(row.version)
      )
        throw new Error('Conversation session state is invalid.');
      await deleteConversationSessionRows(
        tx,
        {
          id: row.id,
          version: row.version,
          generation,
          hidden: 1,
        },
        true,
      );
      verify();
      removed.push(row.id);
    }
  });
  for (const id of removed)
    notifyConversationVisibilityChanged(
      id,
      'deleted',
      protectedDatabaseOwnerIdentity(database),
    );
  if (removed.length) drainVisitQuestionRemovals();
  return removed;
}
