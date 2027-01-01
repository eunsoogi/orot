import type { SqlDatabase } from '@orot/storage';
import type { ProposedConversationChange } from '../../memory/conversationChangeText';
import { scheduleStatementMemory } from '../../memory/scheduleStatementMemory';
import type { ConversationChangeResult } from '../../storage/conversationChanges';
import type { ConversationChangeSource } from '../../storage/conversationChangeSources';

/** Local mutation capability of a call, deliberately absent from read-only
 * evidence tools. A written answer carries its changes instead. */
export interface ConversationChangeWrites {
  changeMemoriesAndRecords(
    source: ConversationChangeSource,
    changes: readonly ProposedConversationChange[],
  ): Promise<readonly ConversationChangeResult[]>;
  /** Writes the status line of an answer or a report that a call kept. */
  recordKeptMemory(
    source: Pick<ConversationChangeSource, 'requestId' | 'sessionId'> & {
      readonly sessionVersion: number;
    },
    /** The list identity, or undefined when it could not be kept. */
    memoryId: string | undefined,
  ): Promise<void>;
}

export function createConversationChangeWrites(
  database: SqlDatabase,
): ConversationChangeWrites {
  // The writers load the whole store, so only a change loads them.
  const open = () =>
    require('../../storage/conversationChanges') as typeof import('../../storage/conversationChanges');
  return {
    async changeMemoriesAndRecords(source, changes) {
      const { applyConversationChanges } = open();
      const results = await applyConversationChanges(database, source, changes);
      scheduleStatementMemory(database);
      return results;
    },
    async recordKeptMemory(source, memoryId) {
      const { recordConversationChange } = open();
      await recordConversationChange(
        database,
        source,
        { item: 'memory', action: 'save' },
        memoryId === undefined ? undefined : { id: memoryId, kind: 'bookmark' },
      );
    },
  };
}
