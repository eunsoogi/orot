import type { TranscriptEvidenceSegment } from '@orot/domain';
import { fireEvent, render, screen } from '@testing-library/react-native';
import RecordingScreen from '../RecordingScreen';
import type { TranscriptEvidenceService } from '../../transcription/transcriptEvidenceService';
import {
  completed,
  createService,
  savedSource,
} from '../recordingScreenSupport';

jest.mock('../nativeRecordingBridge', () => ({
  nativeRecordingBridge: {},
  isSyntheticRecordingProbeAvailable: jest.fn(() => false),
  prepareSyntheticRecordingProbe: jest.fn(),
  simulateRecordingInterruption: jest.fn(),
}));

function transcriptService(
  transcribe: TranscriptEvidenceService['transcribe'] = async () => [],
): TranscriptEvidenceService {
  return {
    load: jest.fn(async () => ({
      source: savedSource,
      segments: [],
      staleArtifacts: [],
    })),
    transcribe: jest.fn(transcribe),
    correct: jest.fn(),
    play: jest.fn(),
  };
}

/** The owning ScrollView must not dismiss the keyboard while revealing a long editor. */
test('keeps the review scroll keyboard-safe only during transcript correction', async () => {
  const { service } = createService();
  const original: TranscriptEvidenceSegment = {
    id: 'synthetic-correction:0:r1',
    transcriptId: 'synthetic-correction:0',
    recordingSourceId: savedSource.id,
    segmentOrdinal: 0,
    revision: 1,
    text: 'A long synthetic transcript. '.repeat(30),
    language: 'en-US',
    audioRange: { startMs: 0, endMs: 6000 },
    recordingDurationMs: completed.durationMs,
    effectiveAt: savedSource.effectiveAt,
    recordedAt: savedSource.recordedAt,
    ingestedAt: savedSource.ingestedAt,
    provenance: { origin: 'derived', sourceRecordIds: [savedSource.id] },
    reviewState: { status: 'unreviewed' },
  };
  let current = original;
  const correct = jest.fn(async (_id: string, text: string) => {
    current = {
      ...original,
      id: 'synthetic-correction:0:r2',
      revision: 2,
      text,
    };
    return current;
  });
  const back = jest.fn();
  await render(
    <RecordingScreen
      onBack={back}
      service={service}
      recordingLibraryService={{
        list: async () => [savedSource],
        deleteRecording: jest.fn(),
      }}
      transcriptService={{
        ...transcriptService(),
        load: async () => ({
          source: savedSource,
          segments: [current],
          staleArtifacts: [],
        }),
        correct,
      }}
    />,
  );
  await fireEvent.press(
    await screen.findByTestId(`recording-details-${savedSource.id}`),
  );
  const microphone = () => screen.queryByTestId('recording-microphone-control');
  const review = () => screen.getByTestId('recording-review-scroll');
  const edit = () => fireEvent.press(screen.getByTestId('transcript-edit-0'));
  const input = () => screen.getByTestId('transcript-input-0');
  await screen.findByTestId('transcript-edit-0');
  expect(review().props.keyboardDismissMode).toBe('on-drag');
  expect(microphone()).toBeVisible();

  await edit();
  expect(microphone()).toBeNull();
  expect(screen.queryByTestId('recording-status')).toBeNull();
  expect(screen.queryByTestId('recording-duration')).toBeNull();
  expect(screen.getByTestId('recording-title')).toBeVisible();
  expect(screen.getByTestId('recording-back')).toBeEnabled();
  expect(input()).toHaveProp('value', original.text);
  expect(review().props).toMatchObject({
    keyboardDismissMode: 'none',
    automaticallyAdjustKeyboardInsets: true,
    keyboardShouldPersistTaps: 'handled',
  });
  await fireEvent.changeText(input(), 'Abandoned edit');
  await fireEvent.press(screen.getByTestId('transcript-cancel-0'));
  expect(correct).not.toHaveBeenCalled();
  expect(review().props.keyboardDismissMode).toBe('on-drag');
  expect(review().props.automaticallyAdjustKeyboardInsets).toBeFalsy();
  expect(microphone()).toBeVisible();

  await edit();
  expect(input()).toHaveProp('value', original.text);
  const revised = 'Exact saved replacement';
  await fireEvent.changeText(input(), revised);
  await fireEvent.press(screen.getByTestId('transcript-save-0'));
  expect(correct).toHaveBeenCalledTimes(1);
  expect(correct).toHaveBeenCalledWith(original.id, revised);
  expect(await screen.findByText(revised)).toBeVisible();
  expect(screen.queryByTestId('transcript-input-0')).toBeNull();
  expect(review().props.keyboardDismissMode).toBe('on-drag');
  expect(microphone()).toBeVisible();

  await edit();
  expect(microphone()).toBeNull();
  await fireEvent.press(screen.getByTestId('recording-detail-close'));
  expect(microphone()).toBeVisible();
  expect(screen.queryByTestId('transcript-input-0')).toBeNull();
  expect(review().props.keyboardDismissMode).toBe('on-drag');
  expect(correct).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByTestId('recording-back'));
  expect(back).toHaveBeenCalledTimes(1);
});
