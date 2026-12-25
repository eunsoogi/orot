import {
  localConversationMemoryIdPrefix,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import { spokenStatement } from '../manualHistory/spokenStatement';
import { notifyCommittedAgentMemoryVisibility } from './agentMemoryVisibilityEvents';
import {
  insertConversationHistoryNote,
  requireUnchangedHistoryEntry,
  setupConversationHistoryReceipts,
} from './conversationHistoryReceipts';
import {
  standingAuthoredMemoryIsCurrent,
  type StandingAuthoredMemoryApproval,
} from './standingAuthoredMemoryApproval';
import { UnwrittenSaveError } from './unwrittenSave';

export interface SpokenStatementSave {
  /** One statement of one call. Any repeat of the save carries the same ID. */
  readonly requestId: string;
  readonly sessionId: string;
  readonly sessionVersion: number;
  /** The app-finalized transcript line the statement was said in. */
  readonly line: string;
  /** The words of that line to keep, copied from it. */
  readonly statement: string;
  /** Kept on the device as memory; otherwise as the user's past history. */
  readonly localOnly: boolean;
  readonly standingApproval?: StandingAuthoredMemoryApproval;
  /** The call still owns the decision to save. */
  readonly current: () => boolean;
}

/** A call has no stored request row, so its open conversation and its live
 * owner prove the source instead. */
async function sessionIsOpen(tx: SqlExecutor, input: SpokenStatementSave) {
  const open = await tx.execute(
    `SELECT 1 FROM conversation_artifact_sessions s
     JOIN conversation_artifact_generation g
       ON g.singleton = 1 AND s.generation = g.generation
     WHERE s.id = ? AND s.version = ? AND s.hidden = 0`,
    [input.sessionId, input.sessionVersion],
  );
  return open.rows.length === 1;
}

/** Save what the user said on a call. The entry and its receipt commit
 * together, so a late or repeated save finds the first one and writes nothing. */
export async function saveSpokenStatement(
  database: SqlDatabase,
  input: SpokenStatementSave,
  signal: AbortSignal,
): Promise<string> {
  const { requestId, sessionId, line, statement } = input;
  let result = '';
  let replaced = false;
  await database.transaction(async tx => {
    const requireOwner = async () => {
      const owned =
        (await sessionIsOpen(tx, input)) &&
        (await standingAuthoredMemoryIsCurrent(
          tx,
          line,
          statement,
          input.standingApproval,
        ));
      if (!owned || signal.aborted || !input.current())
        throw new UnwrittenSaveError('The call no longer owns this save.');
    };
    if (spokenStatement(line, statement) !== statement)
      throw new Error('The statement is not in the call transcript.');
    await requireOwner();
    await setupConversationHistoryReceipts(tx);
    const receipt = await tx.execute(
      'SELECT entry_id, session_id FROM conversation_history_receipts WHERE request_id = ?',
      [requestId],
    );
    const existing = receipt.rows[0];
    if (existing && existing.session_id !== sessionId)
      throw new Error('The statement belongs to another conversation.');
    const id = existing
      ? String(existing.entry_id)
      : (input.localOnly
          ? localConversationMemoryIdPrefix
          : 'conversation-history:') + requestId;
    if (existing) await requireUnchangedHistoryEntry(tx, id, statement);
    else {
      replaced = await insertConversationHistoryNote(tx, id, statement);
      await tx.execute(
        'INSERT INTO conversation_history_receipts VALUES (?, ?, ?, ?)',
        [requestId, sessionId, id, requestId],
      );
    }
    // Leave no gap between the last owner check and the commit.
    await requireOwner();
    tx.commit();
    result = id;
  });
  if (replaced) notifyCommittedAgentMemoryVisibility(database);
  return result;
}
