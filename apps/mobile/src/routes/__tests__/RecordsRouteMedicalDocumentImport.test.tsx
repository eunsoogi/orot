import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { t } from '../../i18n';
import { RecordsRoute } from '../RecordsRoute';
import type { MedicalDocumentImportService } from '../../medicalDocuments/medicalDocumentImportService';

// This test isolates the real route state; native Simulator coverage owns measured reachability.
jest.mock('../../layout/AdaptiveColumns', () => {
  const ReactRuntime = require('react') as typeof import('react');
  const { View } = require('react-native') as typeof import('react-native');
  return {
    AdaptiveColumns: ({
      primary,
      secondary,
      testID,
    }: {
      primary: ReactNode;
      secondary?: ReactNode;
      testID?: string;
    }) => ReactRuntime.createElement(View, { testID }, primary, secondary),
  };
});
jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));

function document(id: string) {
  return {
    id,
    displayName: `${id}.pdf`,
    contentHash: `sha256:${'a'.repeat(64)}` as const,
    sections: [],
  };
}

test('disables the Records body import action while the picker is opening', async () => {
  let finishSelection!: (selected: ReturnType<typeof document> | null) => void;
  const selection = new Promise<ReturnType<typeof document> | null>(resolve => {
    finishSelection = resolve;
  });
  const service: MedicalDocumentImportService = {
    listDocuments: jest.fn().mockResolvedValue([]),
    getDocument: jest.fn().mockResolvedValue(null),
    selectDocument: jest.fn(() => selection),
    saveDocument: jest.fn().mockResolvedValue('saved'),
    discardDocument: jest.fn().mockResolvedValue(undefined),
  };
  const openSchedule = jest.fn();
  await render(
    <RecordsRoute
      onOpenSchedule={openSchedule}
      recordings={[]}
      recordingState="ready"
      onRetryRecordings={jest.fn()}
      onOpenSavedRecordings={jest.fn()}
      onOpenRecording={jest.fn()}
      onOpenHealthLibrary={jest.fn()}
      onOpenManualHistory={jest.fn()}
      documentImportService={service}
    />,
  );

  expect(screen.getByText('파일에서 가져오기')).toBeTruthy();
  expect(
    screen.getByRole('button', { name: '파일에서 의료 문서 가져오기' }),
  ).toBeEnabled();
  // Hold the native picker result pending to observe the disabled body action.
  const selectionPress = fireEvent.press(
    screen.getByTestId('records-import-medical-document'),
  );
  await waitFor(() => {
    expect(screen.getByText(t('medicalDocument.import.opening'))).toBeTruthy();
    expect(
      screen.getByTestId('records-import-medical-document'),
    ).toBeDisabled();
  });
  const schedule = screen.getByRole('button', { name: '일정' });
  expect(schedule).toBeDisabled();
  await fireEvent.press(schedule);
  expect(openSchedule).not.toHaveBeenCalled();
  expect(service.selectDocument).toHaveBeenCalledTimes(1);
  expect(service.selectDocument).toHaveBeenCalledWith('files');

  await act(async () => {
    finishSelection(null);
    await selection;
  });
  await selectionPress;

  expect(screen.getByRole('button', { name: '일정' })).toBeEnabled();

  expect(screen.getByTestId('records-import-medical-document')).toBeEnabled();
  // The hint and the description share this copy; scanned PDFs are a supported import format.
  expect(
    screen.getByTestId('records-import-medical-document').props
      .accessibilityHint,
  ).toBe('스캔본을 포함한 PDF 또는 텍스트 파일을 출처와 함께 저장해요.');
});

test('routes Photos selection separately and returns to both actions after cancellation', async () => {
  const service: MedicalDocumentImportService = {
    listDocuments: jest.fn().mockResolvedValue([]),
    getDocument: jest.fn().mockResolvedValue(null),
    selectDocument: jest.fn().mockResolvedValue(null),
    saveDocument: jest.fn(),
    discardDocument: jest.fn(),
  };
  await render(
    <RecordsRoute
      recordings={[]}
      recordingState="ready"
      onRetryRecordings={jest.fn()}
      onOpenSavedRecordings={jest.fn()}
      onOpenRecording={jest.fn()}
      onOpenHealthLibrary={jest.fn()}
      onOpenManualHistory={jest.fn()}
      documentImportService={service}
    />,
  );
  expect(screen.getByText('사진에서 가져오기')).toBeTruthy();
  await fireEvent.press(
    screen.getByRole('button', { name: '사진에서 의료 문서 가져오기' }),
  );
  expect(service.selectDocument).toHaveBeenCalledWith('photos');
  expect(service.saveDocument).not.toHaveBeenCalled();
  expect(service.discardDocument).not.toHaveBeenCalled();
  expect(screen.getByTestId('records-import-medical-document')).toBeEnabled();
  expect(screen.getByTestId('records-import-medical-photo')).toBeEnabled();
});

test('reviews the selected photo and saves through the existing document service', async () => {
  const photo = {
    ...document('synthetic-photo'),
    previewData: 'data:image/jpeg;base64,c3ludGhldGlj',
    sections: [
      { id: 'section', text: 'Synthetic text', startOffset: 0, endOffset: 14 },
    ],
  };
  const service: MedicalDocumentImportService = {
    listDocuments: jest.fn().mockResolvedValue([]),
    getDocument: jest.fn().mockResolvedValue(null),
    selectDocument: jest.fn().mockResolvedValue(photo),
    saveDocument: jest.fn().mockResolvedValue('saved'),
    discardDocument: jest.fn(),
  };
  await render(
    <RecordsRoute
      recordings={[]}
      recordingState="ready"
      onRetryRecordings={jest.fn()}
      onOpenSavedRecordings={jest.fn()}
      onOpenRecording={jest.fn()}
      onOpenHealthLibrary={jest.fn()}
      onOpenManualHistory={jest.fn()}
      documentImportService={service}
    />,
  );
  await fireEvent.press(screen.getByTestId('records-import-medical-photo'));
  expect(
    screen.getByTestId('medical-document-review-original-photo'),
  ).toBeTruthy();
  expect(screen.getByText('Synthetic text')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('medical-document-save'));
  expect(service.saveDocument).toHaveBeenCalledWith(photo);
});

test('leaves import available when photo retrieval fails', async () => {
  const service: MedicalDocumentImportService = {
    listDocuments: jest.fn().mockResolvedValue([]),
    getDocument: jest.fn().mockResolvedValue(null),
    selectDocument: jest.fn().mockRejectedValue(new Error('Synthetic failure')),
    saveDocument: jest.fn(),
    discardDocument: jest.fn(),
  };
  await render(
    <RecordsRoute
      recordings={[]}
      recordingState="ready"
      onRetryRecordings={jest.fn()}
      onOpenSavedRecordings={jest.fn()}
      onOpenRecording={jest.fn()}
      onOpenHealthLibrary={jest.fn()}
      onOpenManualHistory={jest.fn()}
      documentImportService={service}
    />,
  );
  await fireEvent.press(screen.getByTestId('records-import-medical-photo'));
  expect(
    screen.getByTestId('medical-document-import-status'),
  ).toHaveTextContent(t('medicalDocument.error.importFailed'));
  expect(screen.getByTestId('records-import-medical-photo')).toBeEnabled();
  expect(service.saveDocument).not.toHaveBeenCalled();
});
