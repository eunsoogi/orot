import { t } from '../../i18n';
import { AppButton } from '../../layout/AppButton';

/** Reads a widget's saved report again after a failed read (#3150). */
export function OverviewArtifactRetry({
  testID,
  onRetry,
  retryTestID = `${testID}-retry`,
}: {
  testID: string;
  onRetry?: () => void;
  retryTestID?: string;
}) {
  return onRetry ? (
    <AppButton
      testID={retryTestID}
      title={t('overview.artifact.retryRead')}
      variant="secondary"
      onPress={onRetry}
    />
  ) : null;
}
