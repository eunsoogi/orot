import type { SqlDatabase } from '@orot/storage';
import type { ConversationChangeSource } from '../storage/conversationChangeSources';
import type { ProposedConversationChange } from './conversationChangeText';
import { scheduleStatementMemory } from './scheduleStatementMemory';

/** Carries out what the model proposed in an answer that is already stored. The
 * caller never waits for it, so neither its duration nor its failure reaches
 * the answer. */
export type ApplyConversationChanges = (
  source: ConversationChangeSource,
  changes: readonly ProposedConversationChange[],
  /** The list identity of an answer or a report that this request kept, or null
   * when it could not be kept. */
  keptMemory?: string | null,
) => Promise<void>;

export const applyChangesIn =
  (open: () => Promise<SqlDatabase>): ApplyConversationChanges =>
  async (source, changes, keptMemory) => {
    const { applyConversationChanges, recordConversationChange } =
      require('../storage/conversationChanges') as typeof import('../storage/conversationChanges');
    const database = await open();
    if (keptMemory !== undefined)
      return recordConversationChange(
        database,
        source,
        { item: 'memory', action: 'save' },
        keptMemory === null ? undefined : { id: keptMemory, kind: 'bookmark' },
      );
    await applyConversationChanges(database, source, changes);
    // The notes are written after the answer, whose own indexing run is over.
    scheduleStatementMemory(database);
  };

/** The app's own protected database. */
export const applyAppConversationChanges = applyChangesIn(() => {
  const { openLocalAgentMemoryDatabase } =
    require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
  return openLocalAgentMemoryDatabase();
});
