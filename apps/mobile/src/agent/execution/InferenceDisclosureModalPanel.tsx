import { useRef } from 'react';
import { View, type HostInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  apiKeyNoticeLine,
  ApiKeyVendorNotices,
} from '../../providers/apiKey/ApiKeyVendorNotices';
import { t } from '../../i18n';
import { navigationText } from '../../i18n/navigation';
import { AppButton } from '../../layout/AppButton';
import { AppText as Text } from '../../layout/AppText';
import { FloatingSettingsInsetContext } from '../../layout/floatingSettingsInset';
import {
  MeasuredModalCloseButton,
  useMeasuredModalClosePlacement,
} from '../../layout/MeasuredModalRail';
import { PageHeading } from '../../layout/PageHeading';
import SafeAreaLayout from '../../layout/SafeAreaLayout';
import type { RailPreservingFullscreenPresentation } from '../../layout/useRailPreservingModal';
import { FullTextModal } from '../../privacy/FullTextModal';
import { overseasTransferNotice } from '../../privacy/privacyNotices';
import { PrivacyNoticeModal } from '../../privacy/PrivacyNoticeModal';
import { SettingsListRowFrame } from '../../routes/SettingsListRowFrame';
import { ConsentGroup, useStackedConsentRows } from './ConsentRows';
import type { DisclosureContent } from './disclosureContent';
import { InferenceDisclosureFullText } from './InferenceDisclosureFullText';
import { InferenceDisclosureItems } from './InferenceDisclosureItems';
import { disclosureStyles as styles } from './InferenceDisclosureStyles';
import type { DisclosureItems } from './useDisclosureItems';

interface InferenceDisclosureModalPanelProps {
  readonly content: DisclosureContent;
  readonly choice: DisclosureItems;
  readonly onApprove: () => void;
  readonly onCancel: () => void;
  readonly onClose: () => void;
  readonly cancelLabel?: string;
  readonly presentation?: RailPreservingFullscreenPresentation;
}

/** The one layout of every external transfer consent, in one scrolling column. */
export default function InferenceDisclosureModalPanel({
  content,
  choice,
  onApprove,
  onCancel,
  onClose,
  cancelLabel,
  presentation,
}: InferenceDisclosureModalPanelProps) {
  const insets = useSafeAreaInsets();
  const stacked = useStackedConsentRows();
  const details = {
    transfer: useRef<HostInstance>(null),
    overseas: useRef<HostInstance>(null),
  };
  const { rail, activateAccessibilityEscape } = useMeasuredModalClosePlacement(
    0,
    onClose,
    presentation,
    {
      testID: 'inference-disclosure-close',
      label: navigationText.close.accessibilityLabel,
      allowEscape: false,
    },
  );
  // The safe area already keeps the column off its own inset; add only what the
  // measured rail needs beyond it, so the scroll view itself still reaches the edge.
  const railGap = rail
    ? Math.max(rail.rail.laneWidth - insets[rail.rail.side], 0)
    : 0;
  const { reading, unsaved } = choice.ticks;
  const closeFullText = () => choice.open();

  return (
    // The sheet covers the buttons that a page title makes room for.
    <FloatingSettingsInsetContext value={0}>
      <View
        accessibilityViewIsModal
        onAccessibilityEscape={activateAccessibilityEscape}
        style={styles.window}
        testID="inference-disclosure-sheet"
      >
        <SafeAreaLayout
          outerScrollIndicator
          scrollable
          scrollTestID="inference-disclosure-content"
        >
          <View
            style={
              rail?.rail.side === 'left'
                ? { paddingLeft: railGap }
                : { paddingRight: railGap }
            }
          >
            <View style={styles.column} testID="inference-disclosure-column">
              <PageHeading testID="inference-disclosure-title">
                {t('medicalAppointments.inferenceDisclosure.title')}
              </PageHeading>
              <ConsentGroup testID="inference-disclosure-recipients">
                <SettingsListRowFrame
                  last
                  style={stacked && styles.recipientsStacked}
                >
                  <Text style={styles.label}>
                    {t('medicalAppointments.inferenceDisclosure.recipient')}
                  </Text>
                  <Text
                    style={[
                      styles.recipientNames,
                      !stacked && styles.recipientNamesInline,
                    ]}
                    testID="inference-disclosure-recipient"
                  >
                    {[
                      ...new Set(content.recipients.map(({ name }) => name)),
                    ].join(', ')}
                  </Text>
                </SettingsListRowFrame>
              </ConsentGroup>
              <ApiKeyVendorNotices
                notices={content.vendorNotices?.map(
                  notice => apiKeyNoticeLine(notice) ?? notice,
                )}
                testID="inference-disclosure-vendor-line"
              />
              <InferenceDisclosureItems
                choice={choice}
                details={details}
                titles={{
                  transfer: content.itemTitle,
                  overseas: t('unifiedConsent.overseasTransferTitle'),
                }}
              />
              {unsaved ? (
                <Text accessibilityRole="alert" style={styles.error}>
                  {t('unifiedConsent.choiceUnsaved')}
                </Text>
              ) : null}
              <View
                style={styles.actions}
                testID="inference-disclosure-actions"
              >
                <AppButton
                  accessibilityHint={
                    choice.ready
                      ? undefined
                      : t('inferenceDisclosure.requiredHint')
                  }
                  disabled={!choice.ready}
                  onPress={onApprove}
                  testID="inference-disclosure-allow"
                  title={t('inferenceDisclosure.agree')}
                />
                <AppButton
                  onPress={onCancel}
                  testID="inference-disclosure-cancel"
                  title={
                    cancelLabel ??
                    t('medicalAppointments.inferenceDisclosure.cancel')
                  }
                  variant="neutral"
                />
              </View>
            </View>
          </View>
        </SafeAreaLayout>
        {rail ? <MeasuredModalCloseButton measurement={rail} /> : null}
        <FullTextModal
          id="inference-disclosure"
          onClose={closeFullText}
          returnFocus={details.transfer}
          visible={reading === 'transfer'}
        >
          <InferenceDisclosureFullText
            content={content}
            title={content.itemTitle}
          />
        </FullTextModal>
        <PrivacyNoticeModal
          document={overseasTransferNotice}
          onClose={closeFullText}
          returnFocus={details.overseas}
          visible={reading === 'overseas'}
        />
      </View>
    </FloatingSettingsInsetContext>
  );
}
