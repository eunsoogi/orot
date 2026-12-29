import '../../../test-support/mocks/navigationLeaveRegistration';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { providerSuccess } from '@orot/model-runtime';
import type { AgentMemoryService } from '@orot/agent-memory';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { getAutomaticTranscriptionStore } from '../../recording/automaticTranscriptionStore';
import { RecordingSelectionProvider } from '../../recording/RecordingSelectionContext';
import { createRecordingLibraryService } from '../../recording/recordingLibraryService';
import {
  confirmNativeDeletion,
  mockNativeDeletionAlert,
  requestLibraryRowDeletion,
} from '../../recording/testSupport/nativeDeletionAlert';
import type { NavigationRouteActions } from '../../navigation/navigationRouteContracts';
import {
  createTranscriptEvidenceService,
  transcriptEvidenceService,
} from '../../transcription/transcriptEvidenceService';
import {
  original,
  source,
} from '../../transcription/testSupport/transcriptEvidenceServiceFixtures';
import type { AppleOnDeviceSpeechProvider } from '../../transcription/provider';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { SavedRecordingsRoute } from '../SavedRecordingsRoute';

test('a confirmed saved-list deletion aborts recognition and rejects its late transcript', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const repository = createRecordRepository(database);
    await repository.put('source_record', source);
    const audioDeletion = {
      reconcile: jest.fn(async () => {}),
      stage: jest.fn(async () => {}),
      restore: jest.fn(async () => {}),
      commit: jest.fn(async () => {}),
    };
    const library = createRecordingLibraryService({
      loadRepository: async () => repository,
      assertRecordingStopped: async () => {},
      openMemory: async () => ({}) as AgentMemoryService,
      removeSource: async id => {
        await repository.delete('source_record', id);
        return { sourceDeleted: true, memoriesDeleted: 0 };
      },
      audioDeletion,
    });
    const response = providerSuccess({
      text: original.text,
      language: 'ko-KR',
      segments: [{ text: original.text, startSeconds: 0.25, endSeconds: 1.8 }],
      engine: 'dictation_transcriber' as const,
      runtimeVersion: 'iOS synthetic recognition',
      recordingDurationMs: 5000,
    });
    let finishRecognition!: (result: typeof response) => void;
    const recognition = new Promise<typeof response>(resolve => {
      finishRecognition = resolve;
    });
    const provider = {
      transcribeRecording: jest.fn(
        (
          _request: Parameters<
            AppleOnDeviceSpeechProvider['transcribeRecording']
          >[0],
        ) => recognition,
      ),
    };
    const recap = jest.fn(async () => {});
    const evidence = createTranscriptEvidenceService({
      loadRepository: async () => repository,
      provider,
      onTranscribed: recap,
    });
    // The production route and capture share the singleton-owned store. Only
    // its evidence port is replaced, keeping the real store and SQLite writer.
    const transcribe = jest
      .spyOn(transcriptEvidenceService, 'transcribe')
      .mockImplementation(evidence.transcribe);
    const store = getAutomaticTranscriptionStore(transcriptEvidenceService);
    const actions: NavigationRouteActions<AppNavigationRoute> = {
      route: { key: 'saved-recording-deletion', name: 'saved-recordings' },
      onBack: jest.fn(async () => true),
      onHome: jest.fn(async () => true),
      push: jest.fn(() => null),
      replace: jest.fn(() => null),
      registerLeaveState: jest.fn(() => jest.fn()),
    };
    const alert = mockNativeDeletionAlert();
    let pending: Promise<void> | undefined;
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      // Start the same job owned by the capture screen before entering the library.
      pending = store.start(source.id);
      await waitFor(() =>
        expect(provider.transcribeRecording).toHaveBeenCalledTimes(1),
      );
      const signal = provider.transcribeRecording.mock.calls[0]?.[0].signal;
      expect(signal?.aborted).toBe(false);
      view = await render(
        <RecordingSelectionProvider>
          <SavedRecordingsRoute actions={actions} libraryService={library} />
        </RecordingSelectionProvider>,
      );
      await screen.findByTestId(`recording-library-item-${source.id}`);
      await requestLibraryRowDeletion(source.id);
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
      expect(signal?.aborted).toBe(false);
      await confirmNativeDeletion(alert);
      await waitFor(() => {
        expect(
          screen.queryByTestId(`recording-library-item-${source.id}`),
        ).toBeNull();
        expect(screen.queryByTestId('recording-delete-progress')).toBeNull();
        expect(screen.getByTestId('recording-library-empty')).toBeVisible();
        // The committed row may disappear before final cleanup and the
        // cancellation callback. Wait for the independent route busy guard.
        expect(screen.getByTestId('saved-recordings-new')).toBeEnabled();
        expect(audioDeletion.commit).toHaveBeenCalledWith(source.id);
      });
      // The provider is still held. Capture the cancellation at committed deletion,
      // then deliberately settle an engine that disregards its abort signal.
      await expect(
        repository.get('source_record', source.id),
      ).resolves.toBeNull();
      const abortedAtDeletion = signal?.aborted;
      const snapshotAtDeletion = store.getSnapshot();
      await act(async () => {
        finishRecognition(response);
        await pending;
      });
      await expect(repository.list('transcript_segment')).resolves.toEqual([]);
      expect(recap).not.toHaveBeenCalled();
      // Assert cancellation separately from the repository's own source recheck.
      // The F3 mutation can still discard the data, but must fail this boundary.
      expect(abortedAtDeletion).toBe(true);
      expect(snapshotAtDeletion).toBeNull();
      expect(store.getSnapshot()).toBeNull();
    } finally {
      // Drain recognition before the fixture closes even on the F3 mutation.
      await act(async () => {
        store.cancel(source.id);
        finishRecognition(response);
        await pending;
      });
      await view?.unmount();
      alert.mockRestore();
      transcribe.mockRestore();
    }
  });
});
