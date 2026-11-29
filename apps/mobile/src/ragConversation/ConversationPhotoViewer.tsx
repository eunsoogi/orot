import { t } from '../i18n';
import { FullScreenPhotoViewer } from '../layout/FullScreenPhotoViewer';

/** The Conversation owner decides when to discard or close its current photo. */
export function ConversationPhotoViewer({
  photoURI,
  onClose,
}: {
  readonly photoURI: string;
  readonly onClose: () => void;
}) {
  return (
    <FullScreenPhotoViewer
      closeLabel={t('ragConversation.photo.closeFullScreen')}
      imageLabel={t('ragConversation.photo.preview')}
      onClose={onClose}
      photoURI={photoURI}
      testID="conversation-photo-viewer"
    />
  );
}
