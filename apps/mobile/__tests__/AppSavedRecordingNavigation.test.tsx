import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../packages/storage/__tests__/sqliteTestDatabase';
import App from '../App';
import { createAppointmentStore } from '../test-helpers/appointmentStore';
import { savedSource } from '../src/recording/recordingScreenSupport';
import { recordingLibraryService } from '../src/recording/recordingLibraryService';
import { notifyRecordingTitleCommitted } from '../src/recording/recordingTitleCommit';
import { transcriptEvidenceService } from '../src/transcription/transcriptEvidenceService';

jest.mock('../src/healthkit/autoSyncLocal', () => ({
  syncLocalPreviouslyRequestedHealthKit: jest.fn(async () => ({
    status: 'skipped',
    attemptedFeatures: [],
  })),
}));
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

let database: ReturnType<typeof openSqliteTestDatabase>;
beforeEach(() => {
  database = openSqliteTestDatabase(':memory:');
});
afterEach(() => {
  jest.restoreAllMocks();
  database.close();
});

test.each([false, true])(
  'preserves saved recordings Back and refreshes only for a committed title: %s',
  async committed => {
    const store = createAppointmentStore();
    const owner = createRecordRepository(database.database);
    const snapshot = (source: typeof savedSource) => ({
      owner,
      summaries: [
        {
          source,
          durationMs: 12500,
          transcriptReviewState: 'unreviewed' as const,
        },
      ],
    });
    const reads = jest
      .spyOn(recordingLibraryService, 'listOwnedSummaries')
      .mockResolvedValue(snapshot(savedSource));
    jest.spyOn(transcriptEvidenceService, 'load').mockResolvedValue({
      source: savedSource,
      segments: [],
      staleArtifacts: [],
    });
    await render(
      <App
        loadAppointments={async () => store.repository}
        loadRecordings={async () => [savedSource]}
      />,
    );
    await fireEvent.press(screen.getByTestId('navigation-tab-records'));
    expect(screen.queryByTestId('recording-library-panel')).toBeNull();
    await fireEvent.press(screen.getByTestId('records-open-saved-recordings'));
    await fireEvent.press(
      await screen.findByTestId('recording-details-' + savedSource.id),
    );
    expect(
      (await screen.findByTestId('recording-detail-transcript-toggle')).props
        .accessibilityState,
    ).toMatchObject({ expanded: false });
    expect(screen.getByTestId('recording-export-panel')).toBeTruthy();
    expect(screen.queryByTestId('recording-open-export')).toBeNull();
    expect(await screen.findByTestId('recording-export-menu')).toBeEnabled();
    expect(screen.queryByTestId('recording-export-audio')).toBeNull();
    const readCount = reads.mock.calls.length;
    expect(readCount).toBe(1);
    if (committed) {
      reads.mockResolvedValue(
        snapshot({ ...savedSource, title: 'Committed test title' }),
      );
      await act(async () => notifyRecordingTitleCommitted(savedSource.id));
      expect(reads).toHaveBeenCalledTimes(readCount);
    }
    for (const marker of ['recording-library-panel', 'records-title']) {
      await waitFor(() =>
        expect(screen.getByTestId('navigation-back')).toBeEnabled(),
      );
      await fireEvent.press(screen.getByTestId('navigation-back'));
      expect(await screen.findByTestId(marker)).toBeTruthy();
      if (marker === 'recording-library-panel') {
        expect(
          await screen.findByText(
            committed ? 'Committed test title' : savedSource.title!,
          ),
        ).toBeVisible();
        expect(reads).toHaveBeenCalledTimes(readCount + Number(committed));
      }
    }
    expect(screen.getByTestId('records-open-health-library')).toBeTruthy();
  },
);
