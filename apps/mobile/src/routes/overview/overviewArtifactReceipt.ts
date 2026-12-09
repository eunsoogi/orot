import { useContext } from 'react';
import {
  StartupVisitPreviewReceipt,
  useStartupOverviewGroupReceipt,
} from '../../appEntry/StartupOverviewViewReceipts';
import type { OverviewArtifactIntent } from './OverviewArtifactWidget';

type ReadStatus =
  'empty' | 'loading' | 'error' | 'ineligible' | 'settled' | 'unsaved';

const groups = {
  'daily-report': 'dailySummary',
  'health-summary': 'healthSummary',
  'visit-questions': 'savedVisitQuestions',
  possibilities: undefined,
} as const;

/** Commit the widget's startup receipt from its actual read state. Loading
 * presentation (delay, hold, time-out) never changes it. Visit Questions
 * also need the appointment owner's saved preview: a provisional empty from
 * either source alone cannot release startup. */
export function useOverviewArtifactReceipt(
  intent: OverviewArtifactIntent,
  status: ReadStatus,
) {
  const savedPreview = useContext(StartupVisitPreviewReceipt);
  useStartupOverviewGroupReceipt(
    groups[intent],
    status === 'loading'
      ? undefined
      : intent === 'visit-questions'
        ? !savedPreview
          ? undefined
          : status === 'settled'
            ? savedPreview === 'unavailable'
              ? 'unavailable'
              : 'ready'
            : status === 'error' || status === 'ineligible'
              ? 'unavailable'
              : savedPreview === 'verified-empty'
                ? 'verified-empty'
                : undefined
        : status === 'settled'
          ? 'ready'
          : status === 'empty'
            ? 'verified-empty'
            : 'unavailable',
  );
}
