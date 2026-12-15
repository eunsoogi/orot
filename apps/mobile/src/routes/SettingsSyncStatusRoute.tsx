import { AppText } from '../layout/AppText';
import { t } from '../i18n';
import {
  loadLocalHealthKitAutoSyncSelection,
  loadLocalHealthKitAutoSyncStatus,
} from '../healthkit/autoSyncLocal';
import { SettingsSyncStatusContent } from './SettingsSyncStatusContent';
import { useSettingsSyncDisplayOwner } from './useSettingsSyncDisplayOwner';
import { useMemo } from 'react';
import { useNavigationLeaveStateRegistration } from '../navigation';

type Props = Omit<
  Parameters<typeof SettingsSyncStatusContent>[0],
  'isDisplayCurrent'
>;

export function SettingsSyncStatusRoute(props: Props) {
  const owner = useSettingsSyncDisplayOwner(props.ownership);
  const current = owner?.current;
  const loadSelection =
    props.loadSelection ?? loadLocalHealthKitAutoSyncSelection;
  const loadStatus = props.loadStatus ?? loadLocalHealthKitAutoSyncStatus;
  const readers = useMemo(() => {
    function guarded<T>(load: () => Promise<T>) {
      return async () => {
        if (!current?.()) throw new Error('Sync status owner retired');
        const result = await load();
        if (!current()) throw new Error('Sync status owner retired');
        return result;
      };
    }
    return {
      loadSelection: guarded(loadSelection),
      loadStatus: guarded(loadStatus),
    };
  }, [current, loadSelection, loadStatus]);
  if (!owner) return <SettingsSyncProtectionPlaceholder />;
  return (
    <SettingsSyncStatusContent
      key={owner.epoch}
      {...props}
      {...readers}
      isDisplayCurrent={owner.current}
    />
  );
}

function SettingsSyncProtectionPlaceholder() {
  // There is no Sync action to finish; Back remains available while proof waits.
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  return (
    <AppText testID="settings-sync-status-protection">
      {t('settings.healthData.loading')}
    </AppText>
  );
}
