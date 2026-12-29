import type { ReactNode } from 'react';
import {
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { t } from '../../i18n';
import { AppButton } from '../../layout/AppButton';
import { AppText as Text } from '../../layout/AppText';
import {
  disclosureStyles as styles,
  sideBySideMinWidth,
} from './InferenceDisclosureStyles';
import type { SettingsDisclosureSummary } from './settingsDisclosureSummary';
import type { OverseasTransferChoice } from './useOverseasTransferChoice';

/** The decision. Two buttons share a line at the ordinary text size; larger text, a
 * narrow column and the third button stack them, with the consent first. While the
 * overseas transfer row is not ticked, one line says why the consent waits. */
export function InferenceDisclosureFooter({
  complete,
  overseas,
  summary,
  onDecision,
  localSaveAction,
  columnWidth,
  onLayout,
}: {
  readonly complete: boolean;
  readonly overseas: OverseasTransferChoice;
  readonly summary?: SettingsDisclosureSummary;
  readonly onDecision: (approved: boolean) => void;
  readonly localSaveAction?: ReactNode;
  /** Zero until the page is measured. */
  readonly columnWidth: number;
  readonly onLayout: (event: LayoutChangeEvent) => void;
}) {
  const { fontScale } = useWindowDimensions();
  const sideBySide =
    !localSaveAction &&
    fontScale <= 1 &&
    (columnWidth === 0 || columnWidth >= sideBySideMinWidth);
  const action = sideBySide ? styles.footerAction : undefined;
  const allow = (
    <AppButton
      accessibilityHint={overseas.note}
      disabled={!complete || !overseas.approvable}
      onPress={() => onDecision(true)}
      style={action}
      testID="inference-disclosure-allow"
      title={
        summary?.approveLabel ??
        t(
          summary
            ? 'medicalAppointments.inferenceDisclosure.settingsAgree'
            : 'medicalAppointments.inferenceDisclosure.allow',
        )
      }
    />
  );
  const cancel = (
    <AppButton
      onPress={() => onDecision(false)}
      style={action}
      testID="inference-disclosure-cancel"
      title={
        summary?.cancelLabel ??
        t('medicalAppointments.inferenceDisclosure.cancel')
      }
      variant="neutral"
    />
  );
  return (
    <View onLayout={onLayout} testID="inference-disclosure-decision">
      {overseas.note ? (
        <Text
          style={styles.footerNote}
          testID="inference-disclosure-overseas-transfer-needed"
        >
          {overseas.note}
        </Text>
      ) : null}
      <View
        style={[styles.footer, sideBySide && styles.footerRow]}
        testID="inference-disclosure-footer"
      >
        {sideBySide ? cancel : allow}
        {localSaveAction}
        {sideBySide ? allow : cancel}
      </View>
    </View>
  );
}
