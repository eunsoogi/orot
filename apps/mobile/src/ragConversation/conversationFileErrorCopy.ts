import { t } from '../i18n';
import type { ConversationFilePickerErrorCode } from './conversationFileNativeModule';
import { getRagConversationFailureCopy } from './copy';
import type { ConversationFileTurnResult } from './runConversationFileTurn';

/** The words for a file that could not be chosen. */
export function filePickErrorCopy(
  code: ConversationFilePickerErrorCode,
): string {
  switch (code) {
    case 'UNSUPPORTED_TYPE':
      return t('ragConversation.file.unsupportedFormat');
    case 'INVALID_SIZE':
      return t('ragConversation.file.invalidSize');
    case 'INVALID_CONTENT':
      return t('ragConversation.file.invalidContent');
    default:
      return t('ragConversation.file.unavailable');
  }
}

/** The words for a Send that ended without an answer, if it has any. */
export function fileSendErrorCopy(
  result: ConversationFileTurnResult,
): string | undefined {
  switch (result.status) {
    case 'missing_settings_consent':
      return t('ragConversation.file.settingsConsentRequired');
    case 'size_exceeded':
      return t('ragConversation.file.invalidSize');
    case 'route_changed':
      return t('ragConversation.file.routeChanged');
    case 'busy':
      return t('ragConversation.file.localReaderBusy');
    case 'unreadable':
      return t('ragConversation.file.invalidContent');
    case 'failure':
      return getRagConversationFailureCopy(result.kind);
    case 'unavailable':
      return t('ragConversation.file.unavailable');
    default:
      return undefined;
  }
}
