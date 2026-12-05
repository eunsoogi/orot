// The control saves only a date the user picked; dates are synthetic.
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { createMedicalDocumentImportService } from '../medicalDocumentImportService';
import { createMedicalDocumentExamDateService } from '../medicalDocumentExamDateService';
import { MedicalDocumentExamDateControl } from '../MedicalDocumentExamDateControl';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../testSupport/syntheticCheckupDocument';

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));

const deliver = (nativeEvent: { date?: string; error?: string }) =>
  fireEvent(
    screen.getByTestId('manual-history-date-sheet-anchor', {
      includeHiddenElements: true,
    }),
    'result',
    { nativeEvent },
  );

test('unknown until the user picks a date, then saved to the document, then cleared', async () => {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    const document = syntheticCheckupDocument();
    const repository = await saveSyntheticDocument(database, document);
    const service = createMedicalDocumentImportService({
      loadRepository: async () => repository,
    });
    const setExamDate = createMedicalDocumentExamDateService(
      async () => repository,
    );
    await render(
      <MedicalDocumentExamDateControl
        sourceId={document.id}
        setExamDate={setExamDate}
        timeZone={() => 'Asia/Seoul'}
      />,
    );
    expect(
      screen.getByTestId('medical-document-exam-date-value'),
    ).toHaveTextContent('확인되지 않음');
    // A result for a sheet this control did not open must not write a date.
    await deliver({ date: '2035-01-01' });
    expect(
      (await service.getDocument(document.id))!.effectiveAt,
    ).toBeUndefined();

    await fireEvent.press(
      screen.getByTestId('medical-document-exam-date-choose'),
    );
    await deliver({ date: '2035-02-20' });
    await waitFor(() =>
      expect(
        screen.getByTestId('medical-document-exam-date-value'),
      ).toHaveTextContent('2035-02-20'),
    );
    const saved = await service.getDocument(document.id);
    expect(saved!.effectiveAt).toBe('2035-02-20T00:00:00+09:00');

    await fireEvent.press(
      screen.getByTestId('medical-document-exam-date-clear'),
    );
    await waitFor(() =>
      expect(
        screen.getByTestId('medical-document-exam-date-value'),
      ).toHaveTextContent('확인되지 않음'),
    );
    expect(
      (await service.getDocument(document.id))!.effectiveAt,
    ).toBeUndefined();
  } finally {
    close();
  }
});
