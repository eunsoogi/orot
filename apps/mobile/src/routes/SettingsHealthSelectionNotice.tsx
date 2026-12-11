import type { HealthKitAutoSyncNotice } from '../healthkit/autoSyncSettings';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { HealthDataAuthorizationRecoveryNotice } from './HealthDataAuthorizationRecoveryNotice';

export function SettingsHealthSelectionNotice({
  notice,
}: {
  readonly notice: HealthKitAutoSyncNotice | null;
}) {
  if (notice?.authorizationFailure)
    return (
      <HealthDataAuthorizationRecoveryNotice
        failure={notice.authorizationFailure}
      />
    );
  if (
    notice?.status !== 'selection_save_failed' &&
    notice?.status !== 'retryable'
  )
    return null;
  return (
    <AppText accessibilityRole="alert" testID="health-data-selection-error">
      {t(
        notice.status === 'selection_save_failed'
          ? 'settings.healthData.selectionSaveFailed'
          : 'settings.healthData.retryable',
      )}
    </AppText>
  );
}
