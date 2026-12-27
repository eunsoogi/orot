import type {
  ConversationToolEvent,
  EvidenceCoverage,
} from '@orot/agent-runtime';
import { t } from '../../i18n';

/** Tells a run whose record read failed apart from an answer that failed
 * validation. A run that admitted any evidence is never reported as unread. */
function createOverviewVisitReadFailure() {
  let readFailed = false;
  let admitted = false;
  return {
    observe(event: ConversationToolEvent) {
      readFailed ||= event.status === 'failed';
      admitted ||= (event.resultSummary?.referenceCount ?? 0) > 0;
    },
    result(result: {
      readonly status: string;
      readonly providerErrorCode?: string;
      readonly coverage?: readonly EvidenceCoverage[];
    }) {
      const incomplete = result.coverage?.some(
        row => row.unavailable || row.gaps.length > 0,
      );
      if (
        admitted ||
        result.providerErrorCode ||
        !['unavailable', 'needs_clarification', 'invalid_output'].includes(
          result.status,
        ) ||
        (!readFailed && !incomplete) ||
        result.coverage?.some(row => row.returnedCount > 0)
      )
        return undefined;
      return {
        status: 'unavailable',
        recordsUnread: true,
        message: t('overview.widget.visit.recordsUnread'),
      } as const;
    },
  };
}

type ReadResult = Parameters<
  ReturnType<typeof createOverviewVisitReadFailure>['result']
>[0];

/** Adds the failed-read distinction to a recovery without changing its task. */
export function withVisitReadFailure<TResult, TEmpty, TRest>(
  recovery: TRest & {
    observe(
      next: (event: ConversationToolEvent) => void,
    ): (event: ConversationToolEvent) => void;
    empty(result: TResult): TEmpty;
  },
) {
  const unread = createOverviewVisitReadFailure();
  return {
    ...recovery,
    observe(next: (event: ConversationToolEvent) => void) {
      const observe = recovery.observe(next);
      return (event: ConversationToolEvent) => {
        unread.observe(event);
        observe(event);
      };
    },
    empty: (result: TResult & ReadResult) =>
      unread.result(result) ?? recovery.empty(result),
  };
}
