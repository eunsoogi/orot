import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Appearance, AppState, Dimensions, StyleSheet } from 'react-native';
import { GeneratedReportBrowser } from '../../generatedReports/GeneratedReportBrowser';
import type { GeneratedReportRow } from '../../generatedReports/types';
import { appColors } from '../../layout/appColors';
import { SavedMemoryBrowser } from '../../memory/SavedMemoryBrowser';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { RecordingSelectionProvider } from '../../recording/RecordingSelectionContext';
import type { RecordingLibraryService } from '../../recording/recordingLibraryService';
import type {
  MedicalDocumentImportService,
  MedicalDocumentSourceRecord,
} from '../../medicalDocuments/medicalDocumentImportService';
import type { NavigationRouteActions } from '../../navigation/navigationRouteContracts';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { MedicalDocumentDestination } from '../MedicalDocumentDestination';
import { SavedRecordingsRoute } from '../SavedRecordingsRoute';
import { source } from '../testSupport/savedRecordingsRouteAdaptiveTestSupport';

jest.mock('../../recording/useAutomaticRecordingTranscription', () => ({
  useAutomaticRecordingTranscription: () => ({
    cancel: jest.fn(),
    state: null,
  }),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

const originalWindow = Dimensions.get('window');
const originalScreen = Dimensions.get('screen');
const priorPhase = AppState.currentState;

beforeEach(() => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    protectedDataAvailable: async () => true,
    currentPhase: () => 'active',
    subscribe: () => () => undefined,
    begin: jest.fn(),
    end: jest.fn(),
    isActive: jest.fn(),
  });
});

afterEach(() => {
  AppState.currentState = priorPhase;
  Dimensions.set({ window: originalWindow, screen: originalScreen });
  jest.restoreAllMocks();
});

const ids = ['first', 'last'] as const;
const date = '2035-01-01T00:00:00Z';
const memories = ids.map(id => ({
  id,
  text: 'Synthetic memory ' + id,
  kind: 'preference' as const,
  createdAt: Date.parse(date),
  provenance: { sourceIds: [], reviewState: 'user_confirmed' as const },
}));
const reports: GeneratedReportRow[] = ids.map(id => ({
  key: id,
  id,
  origin: 'summary',
  kind: 'health_summary',
  createdAt: date,
  unavailable: false,
}));
const documents: MedicalDocumentSourceRecord[] = ids.map(id => ({
  id,
  sourceKind: 'medical_document',
  title: 'Synthetic document ' + id,
  ingestedAt: date,
  contentHash: 'sha256:' + 'a'.repeat(64),
  provenance: { origin: 'imported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
}));
const recordings = ids.map(id => ({
  ...source,
  id,
  title: 'Synthetic recording ' + id,
}));
const libraryService: RecordingLibraryService = {
  list: async () => recordings,
  listSummaries: async () =>
    recordings.map(recording => ({
      source: recording,
      durationMs: 93_000,
      transcriptReviewState: 'unreviewed',
    })),
  deleteRecording: jest.fn(),
};
const documentService: MedicalDocumentImportService = {
  listDocuments: async () => documents,
  getDocument: jest.fn(),
  selectDocument: jest.fn(),
  saveDocument: jest.fn(),
  discardDocument: jest.fn(),
};

const groups = [
  [
    'recording-library-lane',
    'recording-library-list',
    'recording-row-content-first',
    'recording-row-content-last',
  ],
  [
    'saved-memory-browser',
    'saved-memory-rows',
    'saved-memory-entry-first',
    'saved-memory-entry-last',
  ],
  [
    'generated-report-browser',
    'generated-report-rows',
    'generated-report-first',
    'generated-report-last',
  ],
  [
    'medical-document-source-library',
    'medical-document-catalog-rows',
    'medical-document-source-0',
    'medical-document-source-1',
  ],
] as const;

/** All four production destination components keep one expandable group, not detached row cards. */
test.each([
  [320, 1, 'light'],
  [390, 2, 'dark'],
  [900, 1, 'light'],
  [900, 2, 'dark'],
] as const)(
  'uses consistent material groups at %spt, text scale %s, appearance %s',
  async (width, fontScale, appearance) => {
    jest.spyOn(Appearance, 'getColorScheme').mockReturnValue(appearance);
    await act(() => {
      const viewport = { ...originalWindow, width, fontScale };
      Dimensions.set({ window: viewport, screen: viewport });
    });
    const onOpenMemory = jest.fn();
    const onOpenReport = jest.fn();
    const onOpenDocument = jest.fn();
    const reportRead = jest.fn();
    const actions: NavigationRouteActions<AppNavigationRoute> = {
      route: { name: 'saved-recordings', key: 'synthetic-recording-route' },
      onBack: jest.fn(),
      onHome: jest.fn(),
      push: jest.fn(),
      replace: jest.fn(),
      registerLeaveState: () => () => undefined,
    };
    await render(
      <>
        <RecordingSelectionProvider>
          <SavedRecordingsRoute
            actions={actions}
            libraryService={libraryService}
          />
        </RecordingSelectionProvider>
        <SavedMemoryBrowser
          load={async () => memories}
          onOpenMemory={onOpenMemory}
        />
        <GeneratedReportBrowser
          destination
          open={async () => ({ list: async () => reports, read: reportRead })}
          onOpenDestination={onOpenReport}
        />
        <MedicalDocumentDestination
          catalog
          active
          service={documentService}
          openDocument={onOpenDocument}
          onBack={async () => true}
        />
      </>,
    );

    for (const [destination, groupId, first, last] of groups) {
      const page = screen.getByTestId(destination);
      const group = await within(page).findByTestId(groupId);
      expect(within(page).getAllByRole('header')).toHaveLength(1);
      expect(page).toHaveStyle({
        minWidth: 0,
        paddingTop: 24,
        paddingHorizontal: width <= 360 ? 0 : 20,
        gap: 12,
      });
      expect(StyleSheet.flatten(group.props.style)).toEqual({
        borderRadius: 16,
        minWidth: 0,
        overflow: 'hidden',
      });
      const faceId = (rowId: string) =>
        rowId.startsWith('recording-row-content') ? rowId : rowId + '-face';
      for (const rowId of [first, last]) {
        const face = within(group).getByTestId(faceId(rowId));
        expect(face).toHaveStyle({
          backgroundColor: appColors.surface,
          paddingHorizontal: 12,
        });
        expect(face).not.toHaveStyle({ borderRadius: 20 });
      }
      expect(within(group).getByTestId(faceId(first) + '-divider')).toHaveStyle(
        {
          height: StyleSheet.hairlineWidth,
          backgroundColor: appColors.border,
          left: 12,
          right: 12,
        },
      );
      expect(within(group).queryByTestId(faceId(last) + '-divider')).toBeNull();
    }
    const recording = screen.getByTestId('recording-details-first');
    expect(recording).toHaveStyle({ minHeight: 44 });
    expect(
      screen.getByTestId('recording-playback-list-button-first'),
    ).toHaveStyle({
      width: 44,
      height: 44,
    });
    await fireEvent.press(recording);
    expect(actions.push).toHaveBeenCalledWith('recording-review');
    await fireEvent.press(screen.getByTestId('saved-memory-entry-first'));
    expect(onOpenMemory).toHaveBeenCalledWith('first');
    await fireEvent.press(screen.getByTestId('generated-report-last'));
    expect(onOpenReport).toHaveBeenCalledWith(reports[1]);
    expect(reportRead).not.toHaveBeenCalled();
    const document = screen.getByTestId('medical-document-source-1');
    const documentTitle = within(document).getByText('Synthetic document last');
    expect(documentTitle.props.allowFontScaling).toBe(true);
    expect(documentTitle.props.numberOfLines).toBeUndefined();
    expect(document).toHaveStyle({ minHeight: 44 });
    expect(document.props.accessibilityLabel).toContain(
      'Synthetic document last',
    );
    await fireEvent.press(document);
    expect(onOpenDocument).toHaveBeenCalledWith('last');
    expect(documentService.getDocument).not.toHaveBeenCalled();
  },
);
