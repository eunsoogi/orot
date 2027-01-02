import { useRef, useState, type ComponentRef, type RefObject } from 'react';
import { ScrollView, StyleSheet, View, type HostInstance } from 'react-native';
import { UnifiedConsentManagementSection } from '../agent/execution/UnifiedConsentManagementSection';
import { t } from '../i18n';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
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
import { settingsGroupGap } from './settingsListColors';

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
  const externalAiHeading = useRef<HostInstance>(null);
  /** The settings name no model, so each row opens the part of the notices about it. */
  function openNotice(heading: RefObject<HostInstance | null>) {
    const content = scroll.current?.getInnerViewRef();
    if (!content) return;
    heading.current?.measureLayout(content, (_x, y) => {
      // Without motion the heading is on screen before VoiceOver goes to it.
      scroll.current?.scrollTo({
        x: 0,
        y: Math.max(0, y - navigationInset.paddingTop),
        animated: false,
      });
      moveAccessibilityFocus(heading);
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
              onOpenOverseasNotice={() => openNotice(overseasHeading)}
              onOpenTransferNotice={() => openNotice(externalAiHeading)}
            />
            <PrivacyNoticeDocument
              document={privacyPolicyNotice}
              sectionHeading={{
                id: 'ai-and-external-services',
                ref: externalAiHeading,
              }}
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
});
