import { t } from '../../i18n';
import { AppButton } from '../../layout/AppButton';
import { AppText } from '../../layout/AppText';
import { overviewArtifactStyles as styles } from './overviewArtifactStyles';
import type { UnsavedHealthSummaryStatus } from './overviewHealthSummaryRead';
import type { OverviewSummarySaveRetry } from './useSummarySaveRetry';

/** The newest Summary was generated but its save failed. This is a known
 * outcome, not a read failure, so it is announced politely rather than as an
 * alert and offers the Conversation save retry when the turn still owns one. */
export function OverviewUnsavedHealthSummary({
  testID,
  reason,
  saveRetry,
  disabled,
}: {
  readonly testID: string;
  readonly reason: UnsavedHealthSummaryStatus;
  readonly saveRetry?: OverviewSummarySaveRetry;
  readonly disabled?: boolean;
}) {
  return (
    <>
      <AppText
        testID={`${testID}-unsaved`}
        accessibilityLiveRegion="polite"
        style={styles.caption}
      >
        {t(
          reason === 'source_unavailable'
            ? 'overview.artifact.summaryUnsavedSource'
            : 'overview.artifact.summaryUnsaved',
        )}
      </AppText>
      {saveRetry ? (
        <AppButton
          testID={`${testID}-retry-save`}
          title={t('ragConversation.conversation.healthSummary.retrySave')}
          variant="secondary"
          disabled={disabled || saveRetry.busy}
          busy={saveRetry.busy}
          onPress={saveRetry.retry}
        />
      ) : null}
    </>
  );
}
