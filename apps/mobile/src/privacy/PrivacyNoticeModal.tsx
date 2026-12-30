import type { PrivacyNoticeDocumentContent } from '../i18n/privacyNoticeTypes';
import { FullTextModal } from './FullTextModal';
import { PrivacyNoticeDocument } from './PrivacyNoticeDocument';

interface PrivacyNoticeModalProps {
  readonly document: PrivacyNoticeDocumentContent | null;
  readonly onClose: () => void;
}

/** One privacy notice in full, opened from a consent row. */
export function PrivacyNoticeModal({
  document,
  onClose,
}: PrivacyNoticeModalProps) {
  return (
    <FullTextModal
      id={document?.id ?? 'closed'}
      onClose={onClose}
      visible={document !== null}
    >
      {document ? (
        <PrivacyNoticeDocument
          document={document}
          testID={`privacy-notice-modal-document-${document.id}`}
        />
      ) : null}
    </FullTextModal>
  );
}
