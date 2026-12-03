import type { ComponentProps } from 'react';
import { hubSpacing } from '../layout/hubSpacing';
import { VerticalPageSections } from '../layout/VerticalPageSections';
import {
  MedicalDocumentReview,
  MedicalDocumentReviewPreview,
} from '../medicalDocuments/MedicalDocumentReview';

/** Keep review controls and preview in their existing separate Records panels. */
export function RecordsDocumentReview(
  props: ComponentProps<typeof MedicalDocumentReview>,
) {
  return (
    <VerticalPageSections
      primary={<MedicalDocumentReview {...props} />}
      secondary={<MedicalDocumentReviewPreview document={props.document} />}
      sectionGap={hubSpacing.item}
      testID="records-document-review-layout"
    />
  );
}
