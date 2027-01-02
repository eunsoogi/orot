import { createManualHistoryEntry } from '@orot/domain';
import {
  autoLocalConversationMemoryIdPrefix,
  insertManualHistoryEntry,
  localConversationMemoryIdPrefix,
  type SqlDatabase,
} from '@orot/storage';
import { setupConversationActionReceipts } from '../conversationActionReceipt';
import { setupConversationHistoryReceipts } from '../conversationHistoryReceipts';
import { setupOrdinaryConversationMemoryNotes } from '../ordinaryConversationMemoryNoteSchema';
import { enqueueManualHistoryMemory } from '../userStatementMemoryJobs';

const prefixes = {
  /** "기억해 줘" that the person confirmed in a dialog. */
  remembered: localConversationMemoryIdPrefix,
  /** A health record that the person confirmed in a dialog. */
  record: 'conversation-history:',
  /** A sentence that one of the three earlier switches kept. */
  automatic: autoLocalConversationMemoryIdPrefix,
};

/** Writes the rows that earlier versions of the app left for one sentence of a
 * conversation. People still have them, so every reader must keep working. */
export async function earlierConversationNote(
  database: SqlDatabase,
  input: {
    readonly requestId: string;
    readonly sessionId: string;
    readonly text: string;
    readonly kind?: keyof typeof prefixes;
    readonly recordedAt?: string;
  },
): Promise<string> {
  const { requestId, sessionId, kind = 'remembered' } = input;
  const id = prefixes[kind] + requestId;
  await database.transaction(async tx => {
    await (kind === 'automatic'
      ? setupOrdinaryConversationMemoryNotes(tx)
      : setupConversationHistoryReceipts(tx));
    await insertManualHistoryEntry(
      tx,
      createManualHistoryEntry({
        id,
        kind: 'note',
        title:
          kind === 'automatic' ? '대화에서 기억한 내용' : '대화에서 남긴 기억',
        details: input.text,
        effectiveDate: { status: 'unknown' },
        recordedAt: input.recordedAt ?? new Date().toISOString(),
      }),
    );
    await enqueueManualHistoryMemory(tx, id);
    await (kind === 'automatic'
      ? tx.execute(
          'INSERT INTO ordinary_conversation_memory_notes VALUES (?, ?, ?)',
          [requestId, sessionId, id],
        )
      : tx.execute(
          'INSERT INTO conversation_history_receipts VALUES (?, ?, ?, ?)',
          [requestId, sessionId, id, requestId],
        ));
  });
  return id;
}

/** The rows of a record that an earlier version committed inside the turn of
 * `conversationActionRecoveryFixture`. Such a turn can still be interrupted on a
 * person's iPhone, so its recovery must keep working. */
export async function committedEarlierSave(
  database: SqlDatabase,
  text = 'Synthetic history',
): Promise<string> {
  const id = await earlierConversationNote(database, {
    requestId: 'request',
    sessionId: 'session',
    kind: 'record',
    text,
  });
  await database.transaction(async tx => {
    await setupConversationActionReceipts(tx);
    await tx.execute(
      'INSERT INTO conversation_action_receipts VALUES (?, ?, ?)',
      ['request', 'session', JSON.stringify(['run', 'tool-1', 0, 'request'])],
    );
    await tx.execute(
      "UPDATE conversation_action_recovery SET status = 'committed', entry_id = ?",
      [id],
    );
  });
  return id;
}
