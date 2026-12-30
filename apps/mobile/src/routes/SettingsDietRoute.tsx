import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { appSpacing } from '../layout/appSpacing';
import { PageHeading } from '../layout/PageHeading';
import { settingsPageStyles } from '../layout/settingsPagePresentation';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { NAVIGATION_CONTENT_GAP } from '../navigation/navigationLayout';
import { SettingsDietMenuAutoAnalysisSection } from './SettingsDietMenuAutoAnalysisSection';
import { SettingsDietRecordSharingSection } from './SettingsDietRecordSharingSection';
import { settingsListSurface } from './settingsListColors';

/** The Diet page moves the existing registration preference, not its consent owner. */
export function SettingsDietRoute({
  onOpenModelSettings,
  onOpenPrivacyConsent,
}: {
  readonly onOpenModelSettings: () => void;
  readonly onOpenPrivacyConsent: () => void;
}) {
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });

  return (
    <NavigationRouteScrollView testID="settings-diet-scroll">
      <AdaptiveColumns
        routeKey="settings-diet"
        testID="settings-diet-layout"
        primary={
          <View style={styles.content}>
            <PageHeading testID="settings-diet-title">
              {t('navigation.tabs.diet')}
            </PageHeading>
            <View style={settingsListSurface}>
              <SettingsDietMenuAutoAnalysisSection
                onOpenModelSettings={onOpenModelSettings}
              />
              <SettingsDietRecordSharingSection
                onOpenPrivacyConsent={onOpenPrivacyConsent}
              />
            </View>
          </View>
        }
      />
    </NavigationRouteScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
    gap: appSpacing.xl,
    ...settingsPageStyles.inset,
    paddingBottom: 28 - NAVIGATION_CONTENT_GAP,
  },
});
