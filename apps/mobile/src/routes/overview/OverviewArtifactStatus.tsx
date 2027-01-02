import { useContext, useState } from 'react';
import { OverviewReportDetailContext } from './OverviewReportNavigation';
import { t, type TranslationKey } from '../../i18n';
import { OverviewArtifactRetry } from './OverviewArtifactRetry';
import { overviewArtifactCopy } from './overviewArtifactCopy';
import type { OverviewArtifactIntent } from './OverviewArtifactWidget';
import { OverviewWidgetStatusLine } from './OverviewWidgetStatusLine';

/** The report adapter over the shared status line: empty, loading or a
 * failed read in the widget's own words, plus 'Load again' once a read has
 * failed or timed out. Generation copy replaces only an otherwise empty line.
 * The panel stays in place, but its headline belongs only to the idle prompt.
 * A concurrent archive read or failure keeps its own status and action. */
export function OverviewArtifactStatus({
  intent,
  status,
  testID,
  onRetry,
  displayOnly,
  generationBusy,
  emphasizeEmpty,
  archiveEmptyVerified,
  message,
  messageText,
  retryTestID,
  inlineRetry,
  statusTestID = `${testID}-status`,
}: {
  readonly retryTestID?: string;
  readonly inlineRetry?: boolean;
  readonly statusTestID?: string;
  readonly intent: OverviewArtifactIntent;
  readonly status: 'empty' | 'loading' | 'error' | 'ineligible';
  readonly testID: string;
  /** Read again; offered only once a read has failed or timed out, so pass
   * it while loading too. */
  readonly onRetry?: () => void;
  readonly displayOnly?: boolean;
  /** The card's own generation button is spinning. */
  readonly generationBusy?: boolean;
  readonly emphasizeEmpty?: boolean;
  /** False is an explicit live-owner receipt; omitted for independently staged reads. */
  readonly archiveEmptyVerified?: boolean;
  /** A cause the owner states instead of the generic text for `status`. */
  readonly message?: TranslationKey;
  /** Pre-resolved cause text used when one canonical string is shared across surfaces. */
  readonly messageText?: string;
}) {
  const detail = useContext(OverviewReportDetailContext);
  const [attempt, setAttempt] = useState(0);
  const copy = overviewArtifactCopy[intent];
  const own = (key: TranslationKey, owned: boolean) =>
    messageText && owned ? messageText : t(message && owned ? message : key);
  return (
    <OverviewWidgetStatusLine
      loading={status === 'loading'}
      failed={status === 'error'}
      attempt={attempt}
      settledText={
        generationBusy && status === 'empty'
          ? t(copy.generating)
          : detail &&
              status === 'empty' &&
              archiveEmptyVerified === false &&
              !message
            ? t('overview.widget.archiveUnconfirmed')
            : own(
                status === 'ineligible'
                  ? 'nextVisit.appointment.none'
                  : detail
                    ? 'overview.analysis.empty'
                    : copy.empty,
                status === 'empty' || status === 'ineligible',
              )
      }
      loadingText={own(copy.loading, status === 'loading')}
      errorText={own(copy.error, status === 'error')}
      hideSpinner={generationBusy}
      emphasizeSettled={
        emphasizeEmpty === true && status === 'empty' && !generationBusy
      }
      testID={statusTestID}
      reservedTestID={`${testID}-status-reserved`}
      inlineAfter={inlineRetry && Boolean(onRetry)}
      renderAfter={shown => (
        <OverviewArtifactRetry
          testID={testID}
          compact={detail}
          retryTestID={retryTestID}
          onRetry={
            shown === 'error' && !displayOnly && onRetry
              ? () => {
                  setAttempt(value => value + 1);
                  onRetry();
                }
              : undefined
          }
        />
      )}
    />
  );
}
