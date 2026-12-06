import { t } from '../../i18n';
import { AppButton } from '../../layout/AppButton';

/** Reads a widget's saved report again after a failed read (#3150). */
export function OverviewArtifactRetry({
  testID,
  onRetry,
}: {
  testID: string;
  onRetry?: () => void;
}) {
  return onRetry ? (
    <AppButton
      testID={`${testID}-retry`}
      title={t('overview.artifact.retryRead')}
      variant="secondary"
      onPress={onRetry}
    />
  ) : null;
}
