import { Alert } from 'react-native';
import { t } from '../i18n';
import type { RecordingRecipient } from './conversationRecordingClarification';

export function confirmSelectedSource(
  label: string,
  recipient: RecordingRecipient,
  signal: AbortSignal,
): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    const finish = (allow: boolean) => {
      signal.removeEventListener('abort', cancel);
      resolve(allow && !signal.aborted);
    };
    const cancel = () => finish(false);
    signal.addEventListener('abort', cancel, { once: true });
    Alert.alert(
      label,
      [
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
      [
        {
          text: t('ragConversation.photo.consentCancel'),
          style: 'cancel',
          onPress: cancel,
        },
        {
          text: t('ragConversation.photo.consentApprove'),
          onPress: () => finish(true),
        },
      ],
      { cancelable: true, onDismiss: cancel },
    );
  });
}

export function confirmTranscript(
  recipient: RecordingRecipient,
  signal: AbortSignal,
) {
  return confirmSelectedSource(
    t('ragConversation.attachment.recordings'),
    recipient,
    signal,
  );
}

export function unsupportedSelectedSource() {
  Alert.alert(t('ragConversation.attachment.unsupported'));
}
