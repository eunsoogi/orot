import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import type { HealthMetricReadState } from './healthMetricReadOwner';

/** Keep idle failure, a retained chart, and the one current user action distinct. */
export function HealthMetricRetryButton({
  state,
  testID,
}: {
  state: HealthMetricReadState<unknown> | undefined;
  testID: string;
}) {
  if (
    !(state?.status === 'unavailable' || state?.status === 'refresh-failed') ||
    !state.retry
  )
    return null;
  return (
    <AppButton
      title={t('healthRecords.retry')}
      variant="secondary"
      size="compact"
      onPress={state.retry}
      testID={testID}
    />
  );
}
