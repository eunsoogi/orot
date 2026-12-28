import type { ReactNode } from 'react';
import {
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { t } from '../../i18n';
import { AppButton } from '../../layout/AppButton';
import {
  disclosureStyles as styles,
  sideBySideMinWidth,
} from './InferenceDisclosureStyles';

/** The decision. Two buttons share a line at the ordinary text size; larger text, a
 * narrow column and the third button stack them, with the consent first. */
export function InferenceDisclosureFooter({
  complete,
  settings,
  approveLabel,
  cancelLabel,
  onDecision,
  localSaveAction,
  columnWidth,
  onLayout,
}: {
  readonly complete: boolean;
  readonly settings: boolean;
  readonly approveLabel?: string;
  readonly cancelLabel?: string;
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
      disabled={!complete}
      onPress={() => onDecision(true)}
      style={action}
      testID="inference-disclosure-allow"
      title={
        approveLabel ??
        t(
          settings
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
      title={cancelLabel ?? t('medicalAppointments.inferenceDisclosure.cancel')}
      variant="neutral"
    />
  );
  return (
    <View
      onLayout={onLayout}
      style={[styles.footer, sideBySide && styles.footerRow]}
      testID="inference-disclosure-footer"
    >
      {sideBySide ? cancel : allow}
      {localSaveAction}
      {sideBySide ? allow : cancel}
    </View>
  );
}
