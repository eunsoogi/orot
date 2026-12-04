import { AppButton } from '../layout/AppButton';
import { t } from '../i18n';
import { navigationText } from '../i18n/navigation';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';

/** Save progress and close emphasis stay inside the editor's existing draft boundary. */
export function ManualHistoryFormActions({
  saving,
  saveDisabled = false,
  isCorrection,
  onSave,
  onClose,
}: {
  saving: boolean;
  saveDisabled?: boolean;
  isCorrection: boolean;
  onSave: () => Promise<void>;
  onClose: () => void;
}) {
  const save = saving
    ? t('manualHistory.form.saving')
    : isCorrection
      ? t('manualHistory.form.saveCorrection')
      : t('manualHistory.form.save');
  const close = t('manualHistory.form.close');
  const hasDock = useNavigationRouteActions([
    {
      id: 'save-history',
      label: save,
      navigationLabel: saving ? navigationText.saving : navigationText.save,
      accessibilityLabel: save,
      testID: 'manual-history-save',
      busy: saving,
      systemImageName: 'checkmark',
      disabled: saving || saveDisabled,
      onPress: onSave,
    },
    {
      id: 'close-history',
      label: close,
      accessibilityLabel: close,
      testID: 'manual-history-form-close',
      systemImageName: 'xmark',
      disabled: saving,
      onPress: onClose,
    },
  ]);
  if (hasDock) return null;
  return (
    <>
      <AppButton
        busy={saving}
        disabled={saving || saveDisabled}
        onPress={onSave}
        testID="manual-history-save"
        title={save}
      />
      <AppButton
        size="compact"
        variant="cancel"
        disabled={saving}
        onPress={onClose}
        testID="manual-history-form-close"
        title={close}
      />
    </>
  );
}
