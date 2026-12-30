import { useState } from 'react';
import { t } from '../../i18n';
import { resetInferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import { presentConfirmation } from '../../ui/confirmDialog';

/** Withdrawing clears the stored consents and invalidates approvals held by active workflows. */
export function useInferenceConsentReset(
  onClearingChange?: (clearing: boolean) => void,
) {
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
    } catch {
      setStatus('failed');
    } finally {
      onClearingChange?.(false);
    }
  }

  function confirmClear() {
    // The stored consents authorize later transmissions, so removal needs an explicit choice.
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
