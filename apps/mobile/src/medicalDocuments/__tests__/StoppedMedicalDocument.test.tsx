import '../../../test-support/mocks/conversationExecution';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { t } from '../../i18n';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { MedicalDocumentDestination } from '../../routes/MedicalDocumentDestination';
import { recentRouteProps } from '../../routes/testSupport/recentRecordsRouteTestSupport';
import { stopDeletionOf } from '../../storage/testSupport/stoppedDeletionRows';
import { MedicalDocumentSourceView } from '../MedicalDocumentSourceView';
import { savedSourceDocument } from '../testSupport/medicalDocumentSourceViewFixtures';

const phase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = phase;
});

const failed = t('medicalDocument.delete.failed');
const renderDetail = (document: ReturnType<typeof savedSourceDocument>) =>
  render(
    <NavigationGeometryProvider>
      <MedicalDocumentSourceView
        document={document}
        onBack={jest.fn()}
        originalCurrent={() => true}
        onDeleted={jest.fn()}
        onDeletionBusyChange={jest.fn()}
      />
    </NavigationGeometryProvider>,
  );
const content = [
  'medical-document-source-evidence',
  'medical-document-source-review-state',
];

test('the detail of a stopped deletion shows its failure and a new deletion, not its content', async () => {
  const document = savedSourceDocument();
  await stopDeletionOf(document);
  await renderDetail(document);
  expect(screen.getByRole('alert')).toHaveTextContent(failed);
  expect(screen.getByTestId('medical-document-source-title')).toBeTruthy();
  expect(screen.getByTestId('medical-document-delete')).toBeEnabled();
  for (const id of content) expect(screen.queryByTestId(id)).toBeNull();
  expect(screen.queryByText(/Synthetic saved page text/)).toBeNull();
});

test('any other detail keeps its content and shows no failure', async () => {
  await renderDetail(savedSourceDocument());
  expect(screen.queryByText(failed)).toBeNull();
  for (const id of content) expect(screen.getByTestId(id)).toBeTruthy();
});

test('the library names the failure on that document only and still opens it', async () => {
  const [stopped, other] = ['stopped', 'other'].map(id => ({
    id,
    sourceKind: 'medical_document' as const,
    title: `Synthetic ${id}.pdf`,
    ingestedAt: '2035-01-01T00:00:00Z',
    contentHash: 'sha256:' + 'a'.repeat(64),
    provenance: { origin: 'imported' as const, sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' as const },
  }));
  await stopDeletionOf(stopped!);
  const openDocument = jest.fn();
  await render(
    <MedicalDocumentDestination
      catalog
      active
      service={{
        ...recentRouteProps().documentImportService!,
        listDocuments: async () => [stopped!, other!] as never,
      }}
      openDocument={openDocument}
      onBack={async () => true}
    />,
  );
  const tile = await screen.findByLabelText(new RegExp(`stopped.*${failed}`));
  expect(screen.getAllByText(failed)).toHaveLength(1);
  expect(
    screen.getByTestId('medical-document-swipe-stopped').props.materialActions,
  ).toHaveLength(1);
  await fireEvent.press(tile);
  expect(openDocument).toHaveBeenCalledWith('stopped');
});
