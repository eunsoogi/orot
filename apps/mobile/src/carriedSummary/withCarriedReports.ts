import type { SqlDatabase } from '@orot/storage';
import type { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import { carriedReportSaved } from './carriedSummaryRuns';
import { carriedTurnReportKind } from './carriedTurnReportKind';

type AppendingStorage = Pick<
  ReturnType<typeof createConversationArtifactStorage>,
  'append'
>;

/** A Disease Possibility, Health Pattern Finder or Visit Questions report is
 * final when its Conversation turn is saved. A Daily Summary turn is not
 * counted here, because its report was saved, and counted, before it. */
export function withCarriedReports<T extends AppendingStorage>(
  storage: T,
  database: SqlDatabase,
): T {
  return {
    ...storage,
    async append(...args: Parameters<AppendingStorage['append']>) {
      const result = await storage.append(...args);
      const [turn] = args;
      if (
        turn.status === 'complete' &&
        carriedTurnReportKind({
          entryIntent: turn.entryIntent,
          healthPattern: turn.healthPattern,
          visitQuestions: turn.visitQuestions,
          ...(turn.dailyReport ? { dailyReport: true } : {}),
          ...(turn.possibilityConversationOnly
            ? { possibilityConversationOnly: true }
            : {}),
        })
      )
        await carriedReportSaved(database, {
          kind: 'turn',
          id: turn.id,
          revision: '',
        });
      return result;
    },
  };
}
