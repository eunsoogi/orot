import { render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { expectSharedPageHeading } from '../../layout/testSupport/pageHeadingTestSupport';
import { MedicalDocumentReview } from '../MedicalDocumentReview';

/** The inline import review replaces the Records page, so it uses the
 * Settings page title at the shared gutter. */
test('uses the Settings page title for the inline import review', async () => {
  await render(
    <MedicalDocumentReview
      document={{
        id: 'synthetic-staged',
        displayName: 'Synthetic staged document.pdf',
        contentHash: 'sha256:synthetic',
        sections: [],
      }}
      reviewGeneration={1}
      busy={false}
      message={null}
      onSave={jest.fn()}
      onCancel={jest.fn()}
    />,
  );
  const title = screen.getByTestId('medical-document-review-title');
  expectSharedPageHeading(title, t('medicalDocument.review.title'));
  expect(screen.getByTestId('medical-document-review-details')).toHaveStyle({
    paddingHorizontal: 20,
    paddingTop: 24,
  });
});
