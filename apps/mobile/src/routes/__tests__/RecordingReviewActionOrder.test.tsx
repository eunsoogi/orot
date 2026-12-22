import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/focusedRoute';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ActionSheetIOS, Alert, AppState } from 'react-native';
import type { ReactNode } from 'react';
import { deferred } from '../../../test-support/deferred';
import { pressAlertButton } from '../../../test-support/pressAlertButton';
import type {
  EncounterReviewService,
  ReviewResult,
} from '../../encounterReview/controller';
import { pending } from '../../encounterReview/testSupport/pending';
import {
  NavigationPrimaryActionContext,
  useNavigationPrimaryActionHost,
  type NavigationRouteAction,
} from '../../navigation/useNavigationPrimaryAction';
import { recordingExportService } from '../../recording/recordingExportService';
import { recordingLibraryService } from '../../recording/recordingLibraryService';
import { RecordingReviewRoute } from '../RecordingReviewRoute';

// Review, export and Delete stay real: each publishes its own page actions.
let mockTitleEligible = true;
jest.mock('../../recording/useRecordingTitleEligibility', () => ({
  useRecordingTitleEligibility: () => () => mockTitleEligible,
}));
jest.mock('../../navigation/NavigationRouteScrollView', () => ({
  NavigationRouteScrollView: ({ children }: { children: ReactNode }) =>
    children,
}));
jest.mock('../../recording/RecordingSelectionContext', () => {
  const selection = {
    summary: {
      source: { id: 'recording-a', title: 'Synthetic recording' },
      durationMs: 3000,
    },
    autoPlay: false,
  };
  return { useRecordingSelection: () => ({ selection }) };
});
jest.mock('../../recording/useAutomaticRecordingTranscription', () => ({
  useAutomaticRecordingTranscription: () => ({}),
}));
jest.mock('../../recording/recordingService', () => ({ recordingService: {} }));
jest.mock('../../recording/RecordingPlaybackControls', () => () => null);
jest.mock('../../transcription/TranscriptEvidencePanel', () => () => null);
jest.mock('../../transcription/transcriptEvidenceService', () => ({
  transcriptEvidenceService: { load: async () => null },
}));
jest.mock('../../recording/recordingExportService', () => ({
  ...jest.requireActual('../../recording/recordingExportService'),
  recordingExportService: { shareAudio: jest.fn(), shareTranscript: jest.fn() },
}));
jest.mock('../../recording/recordingLibraryService', () => ({
  recordingLibraryService: { deleteRecording: jest.fn() },
}));
jest.mock('../../agent/execution/useInferenceConsent', () => {
  const consent = { authorize: async () => 'authorized' };
  return { useInferenceConsent: () => ({ consent, disclosureSheet: null }) };
});

const owner = { isCurrent: () => true, subscribe: () => () => {} };
const exportId = 'recording-export-menu';
const deleteId = 'saved-recording-detail-delete';
let analysis = deferred<ReviewResult>();
const service: EncounterReviewService = {
  restore: async () => ({ status: 'idle' }),
  start: () => {
    analysis = deferred<ReviewResult>();
    return analysis.promise;
  },
  decide: async () => ({ status: 'idle' }),
};

let published: readonly NavigationRouteAction[] = [];
/** Every committed order, so a wrong intermediate frame also fails. */
let frames: string[][] = [];
const ids = () => published.map(action => action.id);
const isDisabled = (id: string) =>
  published.find(action => action.id === id)?.disabled === true;

function Fixture({ covered = false }: { covered?: boolean }) {
  const { host, actions } = useNavigationPrimaryActionHost('recording-review');
  published = actions;
  frames.push(actions.map(action => action.id));
  return (
    <NavigationPrimaryActionContext.Provider value={covered ? null : host}>
      <RecordingReviewRoute reviewService={service} routeOwner={owner} />
    </NavigationPrimaryActionContext.Provider>
  );
}

const press = (id: string) =>
  act(async () => {
    published.find(action => action.id === id)!.onPress();
  });

function expectDeleteLastInEveryFrame() {
  const shown = frames.filter(frame => frame.length > 0);
  expect(shown.length).toBeGreaterThan(0);
  for (const frame of shown)
    expect(frame.slice(-2)).toEqual([exportId, deleteId]);
}

const phase = AppState.currentState;
let sheet: jest.SpyInstance;
let alert: jest.SpyInstance;
beforeEach(() => {
  AppState.currentState = 'active';
  frames = [];
  sheet = jest
    .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
    .mockImplementation(() => {});
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  AppState.currentState = phase;
  jest.restoreAllMocks();
});

const chooseFirst = () => act(async () => sheet.mock.lastCall![1](0));
async function startAnalysis(menu: boolean) {
  await press(menu ? 'recording-analysis-menu' : 'start-encounter');
  if (menu) await chooseFirst();
  expect(ids()).toEqual(['cancel-encounter', exportId, deleteId]);
  expect(isDisabled(deleteId)).toBe(true);
}

test.each([
  ['the analysis menu', true],
  ['the plain analysis button', false],
])(
  'keeps Delete last through analysis, export and deletion with %s',
  async (_name, menu) => {
    mockTitleEligible = menu;
    await render(<Fixture />);
    const start = menu ? 'recording-analysis-menu' : 'start-encounter';
    const expectSettled = (deleteDisabled: boolean) => {
      expect(ids()).toEqual([start, exportId, deleteId]);
      expect(isDisabled(deleteId)).toBe(deleteDisabled);
    };
    expectSettled(false);

    await startAnalysis(menu);
    await act(async () => analysis.resolve({ status: 'no-transcript' }));
    expectSettled(false);

    for (const fails of [false, true]) {
      const sharing = deferred();
      jest
        .mocked(recordingExportService.shareAudio)
        .mockImplementation(async () => {
          await sharing.promise;
          if (fails) throw new Error('synthetic export failure');
          return 'completed';
        });
      await press(exportId);
      await chooseFirst();
      expectSettled(true);
      await act(async () => sharing.resolve());
      expectSettled(false);
    }

    await press(deleteId);
    expectSettled(true);
    await pressAlertButton(alert, 0);
    expectSettled(false);

    const deleting = deferred();
    jest
      .mocked(recordingLibraryService.deleteRecording)
      .mockImplementation(async () => {
        await deleting.promise;
        throw new Error('synthetic deletion failure');
      });
    await press(deleteId);
    await pressAlertButton(alert, 1);
    expectSettled(true);
    await act(async () => deleting.resolve());
    expect(screen.getByTestId('saved-recording-delete-error')).toBeTruthy();
    expectSettled(false);
    expectDeleteLastInEveryFrame();
  },
);

test('keeps Delete last while candidates are selected and after a covering route', async () => {
  mockTitleEligible = true;
  const view = await render(<Fixture />);
  await startAnalysis(true);
  await act(async () => analysis.resolve({ status: 'pending', pending }));
  const review = ['save-encounter', 'deny-encounter', exportId, deleteId];
  expect(ids()).toEqual(review);
  for (const saveDisabled of [true, false]) {
    // Selection changes only the review actions; export and Delete do not change.
    await fireEvent.press(screen.getByTestId('encounter-select-candidate-0'));
    expect(isDisabled('save-encounter')).toBe(saveDisabled);
    expect(ids()).toEqual(review);
  }
  await view.rerender(<Fixture covered />);
  expect(ids()).toEqual([]);
  await view.rerender(<Fixture />);
  expect(ids()).toEqual(review);
  expectDeleteLastInEveryFrame();
});

test('keeps Delete last when the title choice appears or goes away', async () => {
  mockTitleEligible = false;
  const view = await render(<Fixture />);
  for (const eligible of [true, false]) {
    mockTitleEligible = eligible;
    await view.rerender(<Fixture />);
    expect(ids()).toEqual([
      eligible ? 'recording-analysis-menu' : 'start-encounter',
      exportId,
      deleteId,
    ]);
  }
  expectDeleteLastInEveryFrame();
});
