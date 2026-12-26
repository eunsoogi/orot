import { t } from '../i18n';
import type {
  ConversationPhotoState,
  PhotoDraftFailure,
} from './conversationPhotoTypes';

export type ComposerPhotoAccessoryInput = {
  readonly status: ConversationPhotoState<unknown>['status'];
  readonly errorReason?: PhotoDraftFailure;
  readonly deliveryReady?: boolean;
  readonly deliveryMode?: 'ocr' | 'image';
  readonly sendingInTranscript?: boolean;
  readonly cleanupPending?: boolean;
  readonly cleanupOwner?: object;
  readonly isCleanupCurrent?: () => boolean;
  readonly onRetryCleanup?: () => void;
};

export const photoCleanupNotice = 'ragConversation.photo.cleanupFailed';
const unavailableNotice = 'ragConversation.photo.unavailable';

const pickerError = {
  unsupported: 'ragConversation.photo.unsupported',
  empty: 'ragConversation.photo.empty',
  protection: 'ragConversation.photo.protection',
  unavailable: 'ragConversation.photo.pickerUnavailable',
} as const;

/** One projection for the rendered messages and the space or sheet they own. */
export function composerPhotoAccessory(photo?: ComposerPhotoAccessoryInput) {
  const status =
    photo?.status === 'transferring' && !photo.sendingInTranscript
      ? ('ragConversation.photo.transferring' as const)
      : photo?.status === 'error'
        ? photo.errorReason
          ? pickerError[photo.errorReason]
          : ('ragConversation.photo.error' as const)
        : undefined;
  const unavailable: typeof unavailableNotice | undefined =
    photo?.status === 'ready' && (!photo.deliveryReady || !photo.deliveryMode)
      ? unavailableNotice
      : undefined;
  const cleanup = Boolean(photo?.cleanupPending && photo.onRetryCleanup);
  const label: typeof photoCleanupNotice | typeof status | typeof unavailable =
    (cleanup ? photoCleanupNotice : undefined) ?? status ?? unavailable;
  return { status, unavailable, cleanup, label };
}

/** Names the existing photo controls in displayed order without changing their
 * position or filtering returned drafts. The single-photo names are unchanged. */
export function composerPhotoLabels(count: number) {
  return (label: string, index: number) =>
    count > 1
      ? t('ragConversation.photo.positioned', {
          count,
          index: index + 1,
          label,
        })
      : label;
}
