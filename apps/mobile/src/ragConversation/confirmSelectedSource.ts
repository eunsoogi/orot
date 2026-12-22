import { confirmDialog } from '../ui/confirmDialog';
import { Alert } from 'react-native';
import { t } from '../i18n';
import type { RecordingRecipient } from '../aiFeatures/integration/recordingSelectionRecipient';

export function confirmSelectedSource(
  label: string,
  recipient: RecordingRecipient,
  signal: AbortSignal,
): Promise<boolean> {
  return confirmDialog({
    title: label,
    message: [
      t('ragConversation.photo.consentDestination', {
        model: recipient.modelId,
        recipient: recipient.recipient,
      }),
      t(
        recipient.remoteProcessing
          ? 'ragConversation.attachment.remote'
          : 'ragConversation.attachment.local',
      ),
    ].join('\n'),
    cancelLabel: t('ragConversation.photo.consentCancel'),
    confirmLabel: t('ragConversation.photo.consentApprove'),
    signal,
  });
}

export function oversizedHealthRecords() {
  Alert.alert(t('ragConversation.health.tooLarge'));
}

export function unsupportedSelectedSource() {
  Alert.alert(t('ragConversation.attachment.unsupported'));
}
