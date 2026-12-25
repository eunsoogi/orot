import type { ReactElement } from 'react';
import { SummaryHistoryScreen } from '../../diseaseHypotheses/SummaryHistoryScreen';
import type { AiFeatureFlowScreenProps } from './AiFeatureFlowScreenTypes';

/** Keeps the pre-existing saved/history destinations separate from the canonical composer. */
export function renderSavedFeatureScreen(
  { route, services, onRestoreSummary }: AiFeatureFlowScreenProps,
  conversation: ReactElement,
) {
  switch (route) {
    case 'daily-report':
      return conversation;
    case 'summary-history':
      return services.summaryHistory && onRestoreSummary ? (
        <SummaryHistoryScreen
          history={services.summaryHistory}
          onRestore={onRestoreSummary}
        />
      ) : (
        conversation
      );
    default:
      return conversation;
  }
}
