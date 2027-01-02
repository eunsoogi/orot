import { useState } from 'react';
import { t } from '../../i18n';
import {
  resetInferenceConsentReceipts,
  withdrawOverseasTransfer,
} from '../../storage/inferenceConsentStorage';
import { presentConfirmation } from '../../ui/confirmDialog';
import type { ConsentWithdrawal } from './consentRevision';

const withdraw = {
  transfers: () => resetInferenceConsentReceipts(),
  overseas: () => withdrawOverseasTransfer(),
} satisfies Record<ConsentWithdrawal, () => Promise<void>>;

/**
 * Withdraws the consent of one row and leaves the other one as it is. Either withdrawal
 * invalidates approvals held by active workflows.
 * `readAgain` runs before the result is shown, so the rows and the result always agree.
 */
export function useInferenceConsentReset(
  onClearingChange?: (clearing: boolean) => void,
  readAgain?: () => Promise<void>,
) {
  const [status, setStatus] = useState<
    'idle' | 'clearing' | 'cleared' | 'failed'
  >('idle');
  async function clear(withdrawal: ConsentWithdrawal) {
    if (status === 'clearing') return;
    setStatus('clearing');
    onClearingChange?.(true);
    try {
      await withdraw[withdrawal]();
      await readAgain?.();
      setStatus('cleared');
    } catch {
      setStatus('failed');
    } finally {
      onClearingChange?.(false);
    }
  }

  function confirmClear(withdrawal: ConsentWithdrawal) {
    // The stored consents authorize later transmissions, so removal needs an explicit choice.
    const transfer = t('inferenceDisclosure.transferItem');
    const overseas = t('unifiedConsent.overseasTransferTitle');
    const [item, other] =
      withdrawal === 'transfers' ? [transfer, overseas] : [overseas, transfer];
    presentConfirmation(
      t('unifiedConsent.withdrawTitle', { item }),
      t('unifiedConsent.withdrawBody', { item, other }),
      [
        {
          text: t('medicalAppointments.inferenceDisclosure.clearCancelAction'),
          style: 'cancel',
        },
        {
          text: t('medicalAppointments.inferenceDisclosure.clearConfirmAction'),
          style: 'destructive',
          onPress: () => clear(withdrawal),
        },
      ],
    );
  }

  return { status, confirmClear };
}
