import { useContext } from 'react';
import {
  StartupVisitPreviewReceipt,
  useStartupOverviewGroupReceipt,
} from '../../appEntry/StartupOverviewViewReceipts';
import type { OverviewArtifactWidgetProps } from './OverviewArtifactWidget';

/** A covered body can keep its layout but cannot certify a startup handoff. */
export function useOverviewArtifactReceipt(
  { intent, state }: OverviewArtifactWidgetProps,
  covered: boolean,
) {
  const savedPreview = useContext(StartupVisitPreviewReceipt);
  const group =
    intent === 'daily-report'
      ? 'dailySummary'
      : intent === 'health-summary'
        ? 'healthSummary'
        : intent === 'visit-questions'
          ? 'savedVisitQuestions'
          : undefined;
  useStartupOverviewGroupReceipt(
    group,
    covered || state.status === 'loading' || state.status === 'covered'
      ? undefined
      : intent === 'visit-questions'
        ? !savedPreview
          ? undefined
          : state.status === 'settled'
            ? savedPreview === 'unavailable'
              ? 'unavailable'
              : 'ready'
            : state.status === 'error' || state.status === 'ineligible'
              ? 'unavailable'
              : savedPreview === 'verified-empty'
                ? 'verified-empty'
                : undefined
        : state.status === 'settled'
          ? 'ready'
          : state.status === 'empty'
            ? 'verified-empty'
            : 'unavailable',
  );
}
