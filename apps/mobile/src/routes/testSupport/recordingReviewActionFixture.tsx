import type { ReactNode } from 'react';
import { act } from '@testing-library/react-native';
import { ActionSheetIOS, Alert, AppState } from 'react-native';
import { deferred } from '../../../test-support/deferred';
import type {
  EncounterReviewService,
  ReviewResult,
} from '../../encounterReview/controller';

// Review, export and Delete stay real: each publishes its own page actions.
let mockTitleEligible = true;
export const setTitleEligible = (value: boolean) => {
  mockTitleEligible = value;
};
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

export const exportId = 'recording-export-menu';
export const deleteId = 'saved-recording-detail-delete';

type Phase = 'restore' | 'start' | 'decide';
let waiting: Partial<Record<Phase, (result: ReviewResult) => void>> = {};
const wait = (phase: Phase) => () => {
  const next = deferred<ReviewResult>();
  waiting[phase] = next.resolve;
  return next.promise;
};
/** Every review step stays open until the test settles it. */
export const reviewService: EncounterReviewService = {
  restore: wait('restore'),
  start: wait('start'),
  decide: wait('decide'),
};
export const settleReview = (phase: Phase, result: ReviewResult) =>
  act(async () => waiting[phase]!(result));

/** Native menus and alerts record what they would show. */
export function installRecordingReviewPrompts() {
  const phase = AppState.currentState;
  const prompts = {} as { sheet: jest.SpyInstance; alert: jest.SpyInstance };
  beforeEach(() => {
    AppState.currentState = 'active';
    waiting = {};
    prompts.sheet = jest
      .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
      .mockImplementation(() => {});
    prompts.alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => {
    AppState.currentState = phase;
    jest.restoreAllMocks();
  });
  return prompts;
}
