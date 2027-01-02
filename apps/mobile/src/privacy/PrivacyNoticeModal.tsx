import type { ComponentProps } from 'react';
import type { PrivacyNoticeDocumentContent } from '../i18n/privacyNoticeTypes';
import { FullTextModal } from './FullTextModal';
import { PrivacyNoticeDocument } from './PrivacyNoticeDocument';

/** One privacy notice in full, opened from a consent row. */
export function PrivacyNoticeModal({
  document,
  ...modal
}: Omit<ComponentProps<typeof FullTextModal>, 'children' | 'id' | 'title'> & {
  readonly document: PrivacyNoticeDocumentContent;
}) {
  return (
    <FullTextModal {...modal} id={document.id} title={document.title}>
      <PrivacyNoticeDocument
        document={document}
        titled={false}
        testID={`privacy-notice-modal-document-${document.id}`}
      />
    </FullTextModal>
  );
}
