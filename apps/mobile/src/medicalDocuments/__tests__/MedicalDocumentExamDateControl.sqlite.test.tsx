// The control saves only a date the user picked; dates are synthetic.
import '../../../test-support/mocks/hiddenSymbols';
import { AccessibilityInfo, Alert } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { createMedicalDocumentImportService } from '../medicalDocumentImportService';
import { createMedicalDocumentExamDateService } from '../medicalDocumentExamDateService';
import { MedicalDocumentExamDateControl } from '../MedicalDocumentExamDateControl';
import type { MedicalDocumentExamDateResult } from '../medicalDocumentExamDateService';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../testSupport/syntheticCheckupDocument';

const deliver = (nativeEvent: { date?: string; error?: string }) => {
  const anchor = screen.getByTestId('date-selection-sheet-anchor', {
    includeHiddenElements: true,
  });
  return fireEvent(anchor, 'result', {
    nativeEvent: { ...nativeEvent, id: anchor.props.request.id },
  });
};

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
    expect(
      screen.getByTestId('medical-document-exam-date-status'),
    ).toHaveTextContent('검사일을 저장했어요.');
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

test('shows and announces saving, then a saved notice instead of a failure when only the read-back failed', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
  let finish!: (value: MedicalDocumentExamDateResult) => void;
  const setExamDate = jest.fn(
    () =>
      new Promise<MedicalDocumentExamDateResult>(resolve => {
        finish = resolve;
      }),
  );
  await render(
    <MedicalDocumentExamDateControl
      sourceId="synthetic-document"
      setExamDate={setExamDate}
      timeZone={() => 'UTC'}
    />,
  );
  await fireEvent.press(
    screen.getByTestId('medical-document-exam-date-choose'),
  );
  await deliver({ date: '2035-02-20' });
  expect(
    screen.getByTestId('medical-document-exam-date-status'),
  ).toHaveTextContent('검사일을 저장하고 있어요.');
  // The pressed button is exposed as busy; VoiceOver hears the progress.
  expect(screen.getByTestId('medical-document-exam-date-choose')).toBeBusy();
  expect(announce).toHaveBeenLastCalledWith('검사일을 저장하고 있어요.');
  await act(async () => {
    finish({ status: 'saved_unconfirmed', examDate: '2035-02-20' });
  });
  expect(
    screen.getByTestId('medical-document-exam-date-value'),
  ).toHaveTextContent('2035-02-20');
  expect(
    screen.getByTestId('medical-document-exam-date-status'),
  ).toHaveTextContent(
    '검사일을 저장했어요. 저장된 내용을 다시 불러오지 못해, 문서를 다시 열면 확인할 수 있어요.',
  );
  expect(alert).not.toHaveBeenCalled();
  expect(
    screen.getByTestId('medical-document-exam-date-choose'),
  ).not.toBeBusy();
  expect(announce).toHaveBeenLastCalledWith(
    '검사일을 저장했어요. 저장된 내용을 다시 불러오지 못해, 문서를 다시 열면 확인할 수 있어요.',
  );
  alert.mockRestore();
  announce.mockRestore();
});
