import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { AppText as Text } from '../../layout/AppText';
import { appFontSizes, appLineHeights } from '../../layout/appTypography';
import {
  InferenceConsentResetControls,
  useInferenceConsentReset,
} from './InferenceConsentSettings';
import { UnifiedConsentNoticeRows } from './UnifiedConsentManagementRows';
import { useUnifiedConsentChoices } from './useUnifiedConsentChoices';

interface UnifiedConsentManagementSectionProps {
  readonly onClearingChange?: (clearing: boolean) => void;
}

/**
 * Single settings surface for privacy-policy acknowledgment, optional overseas
 * transfer choice, full-text inspection, and clearing stored external transfer consent.
 * Selecting a row never grants outbound inference or search consent. Unselecting the
 * overseas row withdraws every stored transfer consent, after the same confirmation.
 */
export function UnifiedConsentManagementSection({
  onClearingChange,
}: UnifiedConsentManagementSectionProps) {
  const { choices, status, choose, showWithdrawn } = useUnifiedConsentChoices();
  const reset = useInferenceConsentReset({
    onClearingChange,
    onCleared: showWithdrawn,
  });

  return (
    <View style={styles.container} testID="unified-consent-management">
      <Text style={styles.description}>
        {t('unifiedConsent.sectionDescription')}
      </Text>
      <UnifiedConsentNoticeRows
        disabled={
          reset.status === 'clearing' ||
          status === 'loading' ||
          status === 'unreadable'
        }
        onToggleOverseas={() =>
          choices.overseasTransfer
            ? reset.confirmClear()
            : choose('overseasTransfer', true)
        }
        onTogglePolicy={() => choose('privacyPolicy', !choices.privacyPolicy)}
        overseasChecked={choices.overseasTransfer}
        policyChecked={choices.privacyPolicy}
      />
      {status === 'unreadable' || status === 'unsaved' ? (
        <Text
          accessibilityRole="alert"
          style={styles.error}
          testID="unified-consent-choice-error"
        >
          {t(
            status === 'unreadable'
              ? 'unifiedConsent.choicesUnreadable'
              : 'unifiedConsent.choiceUnsaved',
          )}
        </Text>
      ) : null}
      <InferenceConsentResetControls {...reset} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: appSpacing.md,
  },
  description: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
  error: {
    color: appColors.danger,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.callout,
  },
});
