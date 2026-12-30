import { StyleSheet, View } from 'react-native';
import type { CalendarAutoSyncActions } from '../calendar/useCalendarAutoSync';
import { t } from '../i18n';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { PageHeading } from '../layout/PageHeading';
import { appSpacing } from '../layout/appSpacing';
import { settingsPageStyles } from '../layout/settingsPagePresentation';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { SettingsBackupSection } from './SettingsBackupRoute';
import { SettingsPermissionList } from './SettingsPermissionList';
import { SettingsSubsection } from './SettingsSubsection';
import { SettingsSyncStatusRoute } from './SettingsSyncStatusRoute';

/** The pushed Settings page owns one scroller; each section retains its existing controller. */
export function SettingsPermissionsAndSyncRoute({
  calendarSync,
  ownership,
}: {
  readonly calendarSync: CalendarAutoSyncActions;
  readonly ownership?: NavigationRouteOwnership;
}) {
  return (
    <NavigationRouteScrollView testID="settings-permissions-and-sync-scroll">
      <AdaptiveColumns
        routeKey="settings-privacy"
        testID="settings-permissions-and-sync-layout"
        primary={
          <View
            style={styles.content}
            testID="settings-permissions-and-sync-content"
          >
            <PageHeading testID="settings-permissions-and-sync-title">
              {t('settings.permissionsAndSync')}
            </PageHeading>
            <SettingsSubsection title={t('settings.permissions')}>
              <SettingsPermissionList />
            </SettingsSubsection>
            <SettingsSyncStatusRoute
              calendarSync={calendarSync}
              ownership={ownership}
              embedded
            />
            <SettingsBackupSection embedded />
          </View>
        }
      />
    </NavigationRouteScrollView>
  );
}

const styles = StyleSheet.create({
  content: { ...settingsPageStyles.inset, gap: appSpacing.xl, minWidth: 0 },
});
