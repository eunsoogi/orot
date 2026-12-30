import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { AppText as Text } from '../../layout/AppText';
import { appTypography } from '../../layout/appTypography';
import { ConsentGroup, ConsentItemRow } from './ConsentRows';
import { canReuseConsent } from './consentRevision';
import { useInferenceConsentReset } from './useInferenceConsentReset';
import { useOverseasTransferChoice } from './useOverseasTransferChoice';

/**
 * The consent row of the settings. A consent is given on the sheet of a save only, so
 * the row can be unticked and not ticked. Unticking withdraws the overseas consent and
 * every stored transfer consent, after a confirmation. The row stays ticked until all
 * of that is stored, so a withdrawal that failed can be tried again.
 */
export function UnifiedConsentManagementSection({
  onClearingChange,
  onOpenOverseasNotice,
}: {
  readonly onClearingChange?: (clearing: boolean) => void;
  readonly onOpenOverseasNotice: () => void;
}) {
  const { selected, status } = useOverseasTransferChoice();
  const reset = useInferenceConsentReset(onClearingChange);
  const checked = selected || !canReuseConsent();

  return (
    <View style={styles.container} testID="unified-consent-management">
      <ConsentGroup
        caption={{
          text: t('unifiedConsent.managementCaption'),
          testID: 'unified-consent-caption',
        }}
        testID="unified-consent-rows"
      >
        <ConsentItemRow
          checked={checked}
          disabled={
            !checked || status !== 'ready' || reset.status === 'clearing'
          }
          last
          onOpen={onOpenOverseasNotice}
          onToggle={reset.confirmClear}
          testID="unified-consent-overseas-transfer"
          title={t('unifiedConsent.overseasTransferTitle')}
        />
      </ConsentGroup>
      {status === 'unreadable' ? (
        <Text
          accessibilityRole="alert"
          style={[styles.status, styles.error]}
          testID="unified-consent-choice-error"
        >
          {t('unifiedConsent.choicesUnreadable')}
        </Text>
      ) : null}
      {reset.status === 'idle' ? null : (
        <Text
          accessibilityRole={
            reset.status === 'clearing' ? 'progressbar' : 'alert'
          }
          key={reset.status}
          style={[styles.status, reset.status === 'failed' && styles.error]}
          testID={`inference-consent-${reset.status}`}
        >
          {t(resetTexts[reset.status])}
        </Text>
      )}
    </View>
  );
}

const resetTexts = {
  clearing: 'medicalAppointments.inferenceDisclosure.clearing',
  cleared: 'medicalAppointments.inferenceDisclosure.cleared',
  failed: 'medicalAppointments.inferenceDisclosure.clearFailed',
} as const;

const styles = StyleSheet.create({
  container: { gap: appSpacing.md },
  status: { ...appTypography.subhead, paddingHorizontal: appSpacing.lg },
  error: { color: appColors.danger },
});
