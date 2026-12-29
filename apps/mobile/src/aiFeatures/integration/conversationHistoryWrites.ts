import type { ManualHistoryEvidence } from '@orot/domain';
import type { SqlDatabase } from '@orot/storage';
import { scheduleStatementMemory } from '../../memory/scheduleStatementMemory';
import type { ConversationHistorySave } from '../../storage/conversationHealthHistory';
import { isCurrentLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import type { SpokenStatementSave } from '../../storage/spokenStatementSave';

/** Local mutation capability, deliberately absent from read-only evidence tools. */
export interface ConversationHistoryWrites {
  confirmAuthoredMemoryTerminal(
    input: ConversationHistorySave,
    signal: AbortSignal,
  ): Promise<boolean>;
  saveConversationHistory(
    input: ConversationHistorySave,
    signal: AbortSignal,
  ): Promise<string>;
  /** Keep the user's own words from an open call; the caller owns consent. */
  saveSpokenStatement(
    input: SpokenStatementSave,
    signal: AbortSignal,
  ): Promise<string>;
  /** Read a committed action receipt only; never authorize or replay a write. */
  recoverConversationHistory(
    input: ConversationHistorySave,
    signal: AbortSignal,
  ): Promise<string | undefined>;
  /** `stoppedAfterWrite` also confirms the entry of a save that was stopped. */
  recoverConversationHistoryResult(
    input: ConversationHistorySave,
    signal: AbortSignal,
    stoppedAfterWrite?: boolean,
  ): Promise<{ id: string; evidence: ManualHistoryEvidence } | undefined>;
}

export function createConversationHistoryWrites(
  database: SqlDatabase,
): ConversationHistoryWrites {
  return {
    async confirmAuthoredMemoryTerminal(input, signal) {
      const { confirmAuthoredMemoryTerminal } =
        await import('../../storage/conversationAuthoredMemoryTerminal');
      return (
        isCurrentLocalAgentMemoryDatabase(database) &&
        confirmAuthoredMemoryTerminal(database, input, signal)
      );
    },
    async saveConversationHistory(input, signal) {
      const { saveConversationHealthHistory } =
        await import('../../storage/conversationHealthHistory');
      const source = input.approvedSource;
      const prior = source?.protectedPrior;
      const scopedInput =
        prior && source
          ? {
              ...input,
              approvedSource: {
                ...source,
                protectedPrior: {
                  ...prior,
                  current: () =>
                    isCurrentLocalAgentMemoryDatabase(database) &&
                    prior.current(),
                },
              },
            }
          : input;
      const id = await saveConversationHealthHistory(
        database,
        scopedInput,
        signal,
      );
      scheduleStatementMemory(database);
      return id;
    },
    async saveSpokenStatement(input, signal) {
      const { saveSpokenStatement } =
        await import('../../storage/spokenStatementSave');
      const current = () =>
        isCurrentLocalAgentMemoryDatabase(database) && input.current();
      const id = await saveSpokenStatement(
        database,
        { ...input, current },
        signal,
      );
      scheduleStatementMemory(database);
      return id;
    },
    async recoverConversationHistory(input, signal) {
      const { recoverConversationHealthHistory } =
        await import('../../storage/recoverConversationHealthHistory');
      return recoverConversationHealthHistory(database, input, signal);
    },
    async recoverConversationHistoryResult(input, signal, stoppedAfterWrite) {
      const { recoverConversationHealthHistoryResult } =
        await import('../../storage/recoverConversationHealthHistory');
      if (
        input.approvedSource?.protectedPrior &&
        !isCurrentLocalAgentMemoryDatabase(database)
      )
        return undefined;
      const result = await recoverConversationHealthHistoryResult(
        database,
        input,
        signal,
        stoppedAfterWrite,
      );
      return !input.approvedSource?.protectedPrior ||
        isCurrentLocalAgentMemoryDatabase(database)
        ? result
        : undefined;
    },
  };
}
