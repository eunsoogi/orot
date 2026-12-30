import { Alert } from 'react-native';
import { t } from '../i18n';

export function oversizedHealthRecords() {
  Alert.alert(t('ragConversation.health.tooLarge'));
}

export function unsupportedSelectedSource() {
  Alert.alert(t('ragConversation.attachment.unsupported'));
}
