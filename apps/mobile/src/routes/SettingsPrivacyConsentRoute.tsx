import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { UnifiedConsentManagementSection } from '../agent/execution/UnifiedConsentManagementSection';
import { t } from '../i18n';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { appSpacing } from '../layout/appSpacing';
import { PageHeading } from '../layout/PageHeading';
import { settingsPageStyles } from '../layout/settingsPagePresentation';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { NAVIGATION_CONTENT_GAP } from '../navigation/navigationLayout';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { settingsListSurface } from './settingsListColors';
import { SettingsRouteRow } from './SettingsRouteRows';
import { SettingsSubsection } from './SettingsSubsection';

/** The one place that manages every stored external transfer consent. */
export function SettingsPrivacyConsentRoute({
  onOpenPrivacyPolicy,
}: {
  readonly onOpenPrivacyPolicy: () => void;
}) {
  const [clearing, setClearing] = useState(false);
  // Leaving waits until the withdrawal is stored.
  useNavigationLeaveStateRegistration({
    canLeave: !clearing,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: clearing,
    revision: 0,
    inputRevision: 0,
  });
  return (
    <NavigationRouteScrollView testID="settings-privacy-consent-scroll">
      <AdaptiveColumns
        routeKey="settings-privacy-consent"
        testID="settings-privacy-consent-layout"
        primary={
          <View style={styles.content}>
            <PageHeading testID="settings-privacy-consent-title">
              {t('settings.privacy')}
            </PageHeading>
            <SettingsSubsection title={t('unifiedConsent.sectionTitle')}>
              <UnifiedConsentManagementSection onClearingChange={setClearing} />
            </SettingsSubsection>
            <View style={settingsListSurface}>
              <SettingsRouteRow
                symbol="hand.raised.fill"
                tone="neutral"
                title={t('settings.privacyPolicy')}
                onPress={onOpenPrivacyPolicy}
                testID="settings-open-privacy-policy"
                last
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
