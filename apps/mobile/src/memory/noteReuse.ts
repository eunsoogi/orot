import { isLocalConversationMemoryId, type SqlDatabase } from '@orot/storage';
import type { ManualHistoryScreenRecord } from '../manualHistory/types';
import type { AgentSavedMemory } from './unifiedSavedMemories';
import {
  isTooLongForMemory,
  manualHistoryMemory,
  manualHistoryMemoryKey,
} from './userStatementMemory';

/** Whether AI has lost this note for good. `memories` come from the storage read
 * that the lookup tools use, so a copy without `unavailableReason` is one that a
 * lookup returns. A note without a copy waits for the background job, unless
 * that job skips it: its conversation is gone, or its text is too long. */
export function isNoteClosedToModels(
  record: ManualHistoryScreenRecord,
  copies: ReadonlyMap<string | undefined, AgentSavedMemory>,
  withoutConversation: ReadonlySet<string>,
) {
  // The health history lookup reads every other record from its original.
  if (!isLocalConversationMemoryId(record.id)) return false;
  const copy = copies.get(manualHistoryMemoryKey(record.id));
  if (copy) return copy.unavailableReason !== undefined;
  return (
    withoutConversation.has(record.id) ||
    isTooLongForMemory(manualHistoryMemory(record))
  );
}

/** The notes whose conversation is deleted, by the rule of the lookup tools. A
 * list without a note saved from conversation needs no read. */
export async function readNotesWithoutConversation(
  database: SqlDatabase,
  history: readonly ManualHistoryScreenRecord[],
): Promise<ReadonlySet<string>> {
  if (!history.some(row => isLocalConversationMemoryId(row.id)))
    return new Set();
  const { readCommittedScreen } =
    require('../storage/committedScreenRead') as typeof import('../storage/committedScreenRead');
  const { listNotesWithoutConversation } =
    require('../storage/conversationNoteSources') as typeof import('../storage/conversationNoteSources');
  return new Set(
    await readCommittedScreen(database, listNotesWithoutConversation),
  );
}
