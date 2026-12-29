import type { SqlExecutor } from '@orot/storage';
import { listSupersededTranscriptRevisionIds } from './agentMemoryStorageRecords';
import { listNotesWithoutConversation } from './conversationNoteSources';
import { listInvalidatedHealthPeriods } from './healthPeriodDependencies';

/** Sources that no memory for AI may name, although no deletion names them: a
 * replaced transcript revision, a removed period version, and a note whose
 * conversation is gone. */
export async function listInvalidatedMemorySources(
  tx: SqlExecutor,
): Promise<string[]> {
  return [
    ...new Set([
      ...(await listSupersededTranscriptRevisionIds(tx)),
      ...(await listInvalidatedHealthPeriods(tx)),
      ...(await listNotesWithoutConversation(tx)),
    ]),
  ];
}
