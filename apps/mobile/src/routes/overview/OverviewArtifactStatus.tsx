import { useState } from 'react';
import { t, type TranslationKey } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { OverviewArtifactRetry } from './OverviewArtifactRetry';
import { overviewArtifactCopy } from './overviewArtifactCopy';
import { overviewArtifactStyles as styles } from './overviewArtifactStyles';
import type { OverviewArtifactIntent } from './OverviewArtifactWidget';
import { useOverviewLoadingDisplay } from './useOverviewLoadingDisplay';

/** The one status line of a report widget without a result: empty, loading
 * or a failed read, in the widget's own words. Loading appears only after
 * the shared delay, stays for the shared minimum and turns into a failed
 * read after the shared time-out. Loading and empty are not announced
 * (several widgets change together); only a failed read is an alert. */
export function OverviewArtifactStatus({
  intent,
  status,
  testID,
  onRetry,
  displayOnly,
  message,
  retryTestID,
  statusTestID = `${testID}-status`,
}: {
  readonly retryTestID?: string;
  readonly statusTestID?: string;
  readonly intent: OverviewArtifactIntent;
  readonly status: 'empty' | 'loading' | 'error' | 'ineligible';
  readonly testID: string;
  /** Read again; only offered for a failed or timed-out read. */
  readonly onRetry?: () => void;
  readonly displayOnly?: boolean;
  /** A cause the owner states instead of the generic text for `status`. */
  readonly message?: TranslationKey;
}) {
  const [attempt, setAttempt] = useState(0);
  const display = useOverviewLoadingDisplay(status === 'loading', attempt);
  const shown =
    display === 'timed-out'
      ? 'error'
      : display === 'loading'
        ? 'loading'
        : display === 'reserved'
          ? undefined
          : status;
  const copy = overviewArtifactCopy[intent];
  const retry =
    shown === 'error' && !displayOnly && onRetry
      ? () => {
          setAttempt(value => value + 1);
          onRetry();
        }
      : undefined;
  return (
    <>
      {shown === undefined ? (
        // Keep the line's height so the action below does not move.
        <AppText
          style={styles.caption}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          testID={`${testID}-status-reserved`}
        >
          {' '}
        </AppText>
      ) : (
        <AppText
          accessibilityRole={shown === 'error' ? 'alert' : undefined}
          accessibilityLiveRegion="none"
          style={styles.caption}
          testID={statusTestID}
        >
          {t(
            message && shown === status
              ? message
              : shown === 'ineligible'
                ? 'nextVisit.appointment.none'
                : copy[shown],
          )}
        </AppText>
      )}
      <OverviewArtifactRetry
        testID={testID}
        retryTestID={retryTestID}
        onRetry={retry}
      />
    </>
  );
}
