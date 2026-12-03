import type { TranscriptEvidenceSegment } from '@orot/domain';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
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

async function startAndStopRecording() {
  await screen.findByTestId('recording-status');
  await fireEvent.press(screen.getByTestId('recording-consent'));
  await fireEvent.press(screen.getByTestId('recording-microphone-control'));
  await fireEvent.press(screen.getByTestId('recording-microphone-control'));
}

test('exposes transcript review and keeps source export available', async () => {
  const { service } = createService();
  const transcripts = transcriptService();
  await render(
    <RecordingScreen
      onBack={jest.fn()}
      service={service}
      transcriptService={transcripts}
    />,
  );

  await startAndStopRecording();
  expect(await screen.findByText('전사 검토')).toBeTruthy();
  expect(await screen.findByTestId('recording-export-audio')).toBeTruthy();
  expect(screen.getByTestId('recording-export-transcript')).toBeEnabled();
  expect(
    await screen.findByText('이 녹음에는 저장된 전사 내용이 없어요.'),
  ).toBeTruthy();
  // Review keeps keyboard dismissal without making the capture page scrollable.
  expect(screen.queryByTestId('recording-controls-scroll')).toBeNull();
  const controlsScroll = screen.getByTestId('recording-review-scroll');
  expect(controlsScroll.props.keyboardDismissMode).toBe('on-drag');
  expect(transcripts.load).toHaveBeenCalledWith(completed.id);
});

test('starts transcription after saving audio and keeps progress visible', async () => {
  const { service } = createService();
  let finishTranscription: ((segments: never[]) => void) | undefined;
  const pendingTranscription = new Promise<never[]>(resolve => {
    finishTranscription = resolve;
  });
  const transcripts = transcriptService(() => pendingTranscription);
  await render(
    <RecordingScreen
      onBack={jest.fn()}
      service={service}
      transcriptService={transcripts}
    />,
  );

  await startAndStopRecording();
  await waitFor(() => {
    expect(transcripts.transcribe).toHaveBeenCalledWith(
      completed.id,
      expect.any(AbortSignal),
    );
  });
  expect(screen.getByTestId('recording-transcription-progress')).toBeTruthy();
  expect(screen.queryByTestId('recording-source-id')).toBeNull();
  expect(screen.queryByTestId('transcript-create')).toBeNull();

  await act(async () => finishTranscription?.([]));
  await waitFor(() => {
    expect(screen.queryByTestId('recording-transcription-progress')).toBeNull();
  });
});

test('shows retry after on-device transcription fails and reuses the saved audio', async () => {
  const { service } = createService();
  let finishRetry: ((segments: never[]) => void) | undefined;
  const pendingRetry = new Promise<never[]>(resolve => {
    finishRetry = resolve;
  });
  const transcribe = jest
    .fn<
      ReturnType<TranscriptEvidenceService['transcribe']>,
      Parameters<TranscriptEvidenceService['transcribe']>
    >()
    .mockRejectedValueOnce(new Error('on-device transcription unavailable'))
    .mockReturnValueOnce(pendingRetry);
  const transcripts = transcriptService(transcribe);
  await render(
    <RecordingScreen
      onBack={jest.fn()}
      service={service}
      transcriptService={transcripts}
    />,
  );

  await startAndStopRecording();
  expect(
    await screen.findByTestId('recording-transcription-failed'),
  ).toBeTruthy();
  expect(service.saveSource).toHaveBeenCalledWith(completed);
  expect(screen.queryByTestId('recording-source-id')).toBeNull();

  await fireEvent.press(screen.getByTestId('recording-transcription-retry'));
  expect(
    await screen.findByTestId('recording-transcription-progress'),
  ).toBeTruthy();
  expect(transcribe).toHaveBeenCalledTimes(2);
  expect(transcribe).toHaveBeenLastCalledWith(
    completed.id,
    expect.any(AbortSignal),
  );
  await act(async () => finishRetry?.([]));
});

test('does not start transcription until the recording source is linked', async () => {
  const { service } = createService();
  (service.saveSource as jest.Mock).mockRejectedValueOnce(
    new Error('storage unavailable'),
  );
  const transcripts = transcriptService();
  await render(
    <RecordingScreen
      onBack={jest.fn()}
      service={service}
      transcriptService={transcripts}
    />,
  );

  await startAndStopRecording();
  expect(service.saveSource).toHaveBeenCalledWith(completed);
  expect(transcripts.transcribe).not.toHaveBeenCalled();
  expect(screen.queryByTestId('recording-source-id')).toBeNull();

  await fireEvent.press(screen.getByTestId('recording-retry-save'));
  await waitFor(() => {
    expect(transcripts.transcribe).toHaveBeenCalledWith(
      completed.id,
      expect.any(AbortSignal),
    );
  });
});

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
