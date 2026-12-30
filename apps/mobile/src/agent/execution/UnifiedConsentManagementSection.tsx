import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { AppText as Text } from '../../layout/AppText';
import { appTypography } from '../../layout/appTypography';
import { ConsentGroup, ConsentItemRow } from './ConsentRows';
import {
  isWithdrawalUnfinished,
  type ConsentWithdrawal,
} from './consentRevision';
import { useInferenceConsentReset } from './useInferenceConsentReset';
import { useSavedConsents } from './useSavedConsents';

/**
 * The consent rows of the settings, in the order of the sheet. A consent is given on the
 * sheet of a save only, so a row can be unticked and not ticked. Unticking asks first.
 * The external AI row withdraws every stored transfer consent, the overseas row only the
 * overseas choice. A row stays ticked until its whole withdrawal is stored, so one that
 * failed can be tried again.
 */
export function UnifiedConsentManagementSection({
  onClearingChange,
  onOpenOverseasNotice,
  onOpenTransferNotice,
}: {
  readonly onClearingChange?: (clearing: boolean) => void;
  readonly onOpenOverseasNotice: () => void;
  readonly onOpenTransferNotice: () => void;
}) {
  const { overseas, readAgain, transfer } = useSavedConsents();
  const reset = useInferenceConsentReset(onClearingChange, readAgain);
  const row = (
    { selected, status }: typeof transfer,
    withdrawal: ConsentWithdrawal,
  ) => {
    const checked = selected || isWithdrawalUnfinished(withdrawal);
    return {
      checked,
      disabled: !checked || status !== 'ready' || reset.status === 'clearing',
      onToggle: () => reset.confirmClear(withdrawal),
    };
  };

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
          {...row(transfer, 'transfers')}
          last={false}
          onOpen={onOpenTransferNotice}
          testID="unified-consent-transfer"
          title={t('inferenceDisclosure.transferItem')}
        />
        <ConsentItemRow
          {...row(overseas, 'overseas')}
          last
          onOpen={onOpenOverseasNotice}
          testID="unified-consent-overseas-transfer"
          title={t('unifiedConsent.overseasTransferTitle')}
        />
      </ConsentGroup>
      {[transfer, overseas].some(({ status }) => status === 'unreadable') ? (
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
