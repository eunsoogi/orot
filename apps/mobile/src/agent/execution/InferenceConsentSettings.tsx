import { useState } from 'react';
import { t } from '../../i18n';
import { StyleSheet, View } from 'react-native';
import { AppButton } from '../../layout/AppButton';
import { AppText } from '../../layout/AppText';
import { resetInferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import { appSpacing } from '../../layout/appSpacing';
import { presentConfirmation } from '../../ui/confirmDialog';

const styles = StyleSheet.create({
  container: { gap: appSpacing.sm },
});

interface InferenceConsentResetOptions {
  readonly onClearingChange?: (clearing: boolean) => void;
  readonly onCleared?: () => void;
}

/** Revoking consent clears durable receipts and invalidates approvals held by active workflows. */
export function useInferenceConsentReset({
  onClearingChange,
  onCleared,
}: InferenceConsentResetOptions) {
  const [status, setStatus] = useState<
    'idle' | 'clearing' | 'cleared' | 'failed'
  >('idle');
  async function clear() {
    if (status === 'clearing') return;
    setStatus('clearing');
    onClearingChange?.(true);
    try {
      await resetInferenceConsentReceipts();
      setStatus('cleared');
      onCleared?.();
    } catch {
      setStatus('failed');
    } finally {
      onClearingChange?.(false);
    }
  }

  function confirmClear() {
    // The persistent consent receipts authorize later transmissions, so removal needs an explicit choice.
    presentConfirmation(
      t('medicalAppointments.inferenceDisclosure.clearConfirmationTitle'),
      t('medicalAppointments.inferenceDisclosure.clearConfirmationBody'),
      [
        {
          text: t('medicalAppointments.inferenceDisclosure.clearCancelAction'),
          style: 'cancel',
        },
        {
          text: t('medicalAppointments.inferenceDisclosure.clearConfirmAction'),
          style: 'destructive',
          onPress: clear,
        },
      ],
    );
  }

  return { status, confirmClear };
}

export function InferenceConsentSettings(
  options: InferenceConsentResetOptions,
) {
  return (
    <InferenceConsentResetControls {...useInferenceConsentReset(options)} />
  );
}

/** The clear action and its outcome, for a surface that also starts the reset itself. */
export function InferenceConsentResetControls({
  status,
  confirmClear,
}: ReturnType<typeof useInferenceConsentReset>) {
  return (
    <View style={styles.container}>
      <AppButton
        variant="neutral"
        title={t('medicalAppointments.inferenceDisclosure.clear')}
        disabled={status === 'clearing'}
        onPress={confirmClear}
        testID="inference-consent-clear"
      />
      {status === 'clearing' ? (
        <AppText
          accessibilityRole="progressbar"
          testID="inference-consent-clearing"
        >
          {t('medicalAppointments.inferenceDisclosure.clearing')}
        </AppText>
      ) : null}
      {status === 'cleared' ? (
        <AppText accessibilityRole="alert" testID="inference-consent-cleared">
          {t('medicalAppointments.inferenceDisclosure.cleared')}
        </AppText>
      ) : null}
      {status === 'failed' ? (
        <AppText accessibilityRole="alert" testID="inference-consent-failed">
          {t('medicalAppointments.inferenceDisclosure.clearFailed')}
        </AppText>
      ) : null}
    </View>
  );
}
