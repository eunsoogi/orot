import type { ComponentProps } from 'react';
import type { PrivacyNoticeDocumentContent } from '../i18n/privacyNoticeTypes';
import { FullTextModal } from './FullTextModal';
import { PrivacyNoticeDocument } from './PrivacyNoticeDocument';

/** One privacy notice in full, opened from a consent row. */
export function PrivacyNoticeModal({
  document,
  ...modal
}: Omit<ComponentProps<typeof FullTextModal>, 'children' | 'id'> & {
  readonly document: PrivacyNoticeDocumentContent;
}) {
  return (
    <FullTextModal {...modal} id={document.id}>
      <PrivacyNoticeDocument
        document={document}
        testID={`privacy-notice-modal-document-${document.id}`}
      />
    </FullTextModal>
  );
}
