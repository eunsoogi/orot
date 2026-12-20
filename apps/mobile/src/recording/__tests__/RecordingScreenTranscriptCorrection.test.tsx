import '../testSupport/mockRecordingBridge';
import type { TranscriptEvidenceSegment } from '@orot/domain';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { deferred } from '../../../test-support/deferred';
import RecordingScreen from '../RecordingScreen';
import type { TranscriptEvidenceService } from '../../transcription/transcriptEvidenceService';
import {
  completed,
  createService,
  savedSource,
} from '../recordingScreenSupport';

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
  const held = deferred();
  const correct = jest.fn(async (_id: string, text: string) => {
    await held.promise;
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
  const field = screen.getByTestId('transcript-edit-field-0');
  expect(within(field).getByTestId('transcript-input-0')).toBe(input());
  expect(field).toHaveStyle({ borderRadius: 9999 });
  expect(StyleSheet.flatten(field.props.style).borderWidth).toBeUndefined();
  expect(input()).toHaveStyle({ minHeight: 96, textAlignVertical: 'top' });
  expect(input()).toHaveProp('multiline', true);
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
  const revised = 'Exact saved replacement.\nKeeps the newline.';
  await fireEvent.changeText(input(), revised);
  const saving = fireEvent.press(screen.getByTestId('transcript-save-0'));
  try {
    await waitFor(() => expect(input()).toHaveProp('editable', false));
    expect(input()).toHaveProp('value', revised);
    expect(screen.getByTestId('transcript-cancel-0')).toBeDisabled();
  } finally {
    await act(async () => held.resolve());
    await saving;
  }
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
