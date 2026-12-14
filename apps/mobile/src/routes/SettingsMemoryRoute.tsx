import { PageHeading } from '../layout/PageHeading';
import { settingsPageStyles } from '../layout/settingsPagePresentation';
import { StyleSheet, View } from 'react-native';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { settingsListColors } from './settingsListColors';
import { t } from '../i18n';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { SettingsAutomaticMemorySection } from './SettingsAutomaticMemorySection';
import { SettingsDailyReportMemorySection } from './SettingsDailyReportMemorySection';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';

export function SettingsMemoryRoute({
  ownership,
}: { readonly ownership?: NavigationRouteOwnership } = {}) {
  // Navigating back retires the same guarded write ownership as leaving Privacy did.
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  return (
    <NavigationRouteScrollView testID="settings-memory-scroll">
      <View style={styles.background}>
        <AdaptiveColumns
          routeKey="settings-memory"
          testID="settings-memory-layout"
          primary={
            <View style={styles.page}>
              <PageHeading testID="settings-memory-title">
                {t('settings.memory')}
              </PageHeading>
              <View style={styles.group} testID="settings-memory-controls">
                <SettingsAutomaticMemorySection ownership={ownership} />
                <View style={styles.divider} />
                <SettingsAutomaticMemorySection ownership={ownership} routine />
                <View style={styles.divider} />
                <SettingsAutomaticMemorySection ownership={ownership} general />
                <View style={styles.divider} />
                <SettingsAutomaticMemorySection
                  ownership={ownership}
                  scope="visit-questions-link"
                />
                <View style={styles.divider} />
                <SettingsDailyReportMemorySection ownership={ownership} />
              </View>
            </View>
          }
        />
      </View>
    </NavigationRouteScrollView>
  );
}
const styles = StyleSheet.create({
  background: { flexGrow: 1 },
  page: {
    flexGrow: 1,
    // The AdaptiveColumns lane already excludes space reserved by navigation.
    width: '100%',
    ...settingsPageStyles.inset,
    paddingBottom: appSpacing.xl,
    gap: appSpacing.xl,
  },
  group: {
    backgroundColor: settingsListColors.row,
    borderRadius: appRadii.card,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: settingsListColors.separator,
    marginHorizontal: appSpacing.lg,
  },
});
