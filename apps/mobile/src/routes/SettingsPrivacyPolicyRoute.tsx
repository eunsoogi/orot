import { useRef, useState, type ComponentRef } from 'react';
import { ScrollView, StyleSheet, View, type HostInstance } from 'react-native';
import { UnifiedConsentManagementSection } from '../agent/execution/UnifiedConsentManagementSection';
import { t } from '../i18n';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import {
  appFontSizes,
  appLineHeights,
  appTypography,
} from '../layout/appTypography';
import { DocumentText as Text } from '../layout/DocumentText';
import { moveAccessibilityFocus } from '../layout/moveAccessibilityFocus';
import { PageHeading } from '../layout/PageHeading';
import { settingsPageInsets } from '../layout/settingsPagePresentation';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { useNavigationEdgeVerticalScroll } from '../navigation/navigationEdgeScroll';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { PrivacyNoticeDocument } from '../privacy/PrivacyNoticeDocument';
import {
  overseasTransferNotice,
  privacyPolicyNotice,
} from '../privacy/privacyNotices';
import { settingsGroupGap, settingsTextSurface } from './settingsListColors';

/** The one place that withdraws external transfer consents, with both notices in full. */
export function SettingsPrivacyPolicyRoute() {
  const navigationInset = settingsPageInsets(useNavigationContentInset());
  // This page owns the scroll viewport; the panels retain their readable inset.
  const edge = useNavigationEdgeVerticalScroll({
    trailingPadding: navigationInset.paddingRight,
  });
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
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const overseasHeading = useRef<HostInstance>(null);
  function openOverseasNotice() {
    const content = scroll.current?.getInnerViewRef();
    if (!content) return;
    overseasHeading.current?.measureLayout(content, (_x, y) => {
      // Without motion the heading is on screen before VoiceOver goes to it.
      scroll.current?.scrollTo({
        x: 0,
        y: Math.max(0, y - navigationInset.paddingTop),
        animated: false,
      });
      moveAccessibilityFocus(overseasHeading);
    });
  }

  return (
    <ScrollView
      testID="settings-privacy-scroll"
      {...edge.indicatorProps}
      contentContainerStyle={[
        styles.container,
        navigationInset,
        edge.contentStyle,
      ]}
      ref={scroll}
      style={[styles.scrollView, edge.scrollViewStyle]}
    >
      <AdaptiveColumns
        primary={
          <View style={styles.sections}>
            <PageHeading testID="settings-privacy-policy-title">
              {t('settings.privacyPolicy')}
            </PageHeading>
            <UnifiedConsentManagementSection
              onClearingChange={setClearing}
              onOpenOverseasNotice={openOverseasNotice}
            />
            <View
              style={styles.externalSection}
              testID="settings-privacy-policy-summary"
            >
              <Text accessibilityRole="header" style={appTypography.bodyStrong}>
                {t('settings.externalTransfer')}
              </Text>
              <Text style={styles.body}>
                {t('settings.externalTransferSummary')}
              </Text>
              <Text style={styles.body}>
                {t('settings.externalTransferPrivacy')}
              </Text>
            </View>
            <PrivacyNoticeDocument
              document={privacyPolicyNotice}
              testID="settings-privacy-policy-document"
            />
            <PrivacyNoticeDocument
              document={overseasTransferNotice}
              headingRef={overseasHeading}
              testID="settings-privacy-external-transfer"
            />
          </View>
        }
        routeKey="settings-privacy-policy"
        testID="settings-privacy-columns"
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollView: { flex: 1 },
  container: { flexGrow: 1 },
  sections: { gap: settingsGroupGap, minWidth: 0 },
  externalSection: { ...settingsTextSurface, gap: appSpacing.sm },
  body: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
});
