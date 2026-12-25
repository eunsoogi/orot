import { captureOverviewDailyReportProtection } from '../../ragConversation/conversationToolProtection';
import type { readColdConversationSearch } from './coldConversationSearch';
import type { ColdRagCompletion } from './coldRagCompletion';
import type { ColdRagInput } from './restoreColdRagInvocation';

/** The tool policy of `conversationPublicSearchPlan` for a continued question:
 * a literature request and a question the app opened get no composer views. */
export function coldToolPolicy(
  { descriptor, dependencies, signal }: ColdRagInput,
  search: ReturnType<typeof readColdConversationSearch>,
) {
  const { completion } = descriptor.reconstruction;
  const intent = (completion as unknown as ColdRagCompletion | undefined)
    ?.entryContext?.intent;
  return {
    publicSearchSucceeded: !search || search.status === 'success',
    literatureOnly: search?.literatureOnly,
    overviewDailyReport: dependencies.overviewDailyReport,
    captureOverviewDailyReportProtection,
    ...(!search?.literatureOnly && (!intent || intent === 'conversation')
      ? {
          preparationOwner: {
            operationRunId: descriptor.manifest.operationRunId,
            signal,
          },
        }
      : {}),
  };
}
