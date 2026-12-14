import { t } from '../i18n';
import { navigationText } from '../i18n/navigation';
import { confirmDialog } from '../ui/confirmDialog';

/** A stale/cancelled dialog cannot grant authority to a later request. */
export function confirmHistorySave(
  text: string,
  signal: AbortSignal,
): Promise<boolean> {
  return confirmDialog({
    title: t('historyDisplay.saveTitle'),
    message: text,
    cancelLabel: navigationText.cancel.label,
    confirmLabel: navigationText.save,
    signal,
  });
}
