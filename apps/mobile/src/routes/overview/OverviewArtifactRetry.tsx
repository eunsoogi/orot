import { t } from '../../i18n';
import { ReportActionButton } from '../../layout/ReportActionButton';
import { AppButton } from '../../layout/AppButton';

/** Reads a widget's saved report again after a failed read (#3150). */
export function OverviewArtifactRetry({
  testID,
  onRetry,
  recoveryPanel,
  compact = false,
  retryTestID = `${testID}-retry`,
}: {
  recoveryPanel?: boolean;
  compact?: boolean;
  testID: string;
  onRetry?: () => void;
  retryTestID?: string;
}) {
  if (onRetry && (recoveryPanel || compact))
    return (
      <ReportActionButton
        label={t('overview.artifact.retryRead')}
        outlined={recoveryPanel && !compact}
        stretch={recoveryPanel && !compact}
        testID={retryTestID}
        onPress={onRetry}
      />
    );
  return onRetry ? (
    <AppButton
      testID={retryTestID}
      title={t('overview.artifact.retryRead')}
      variant="secondary"
      onPress={onRetry}
    />
  ) : null;
}
