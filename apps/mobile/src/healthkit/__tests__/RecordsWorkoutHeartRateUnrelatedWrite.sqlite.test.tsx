import { AppState } from 'react-native';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { HealthObservationPageLoader } from '@orot/storage';
import { renderWithRootSafeArea } from '../../../test-support/safeAreaTestProviders';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';
import {
  resultFor,
  setup,
} from '../../routes/overview/testSupport/overviewWorkoutCardHarness';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

// A Conversation tool commits an unrelated row while the Workout heart rate is
// read. The value stays; only a replaced database retires the read.
test.each(['unrelated write', 'replaced owner'] as const)(
  'Workout month heart rate after an %s during the read',
  async change => {
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    const lane = await setup();
    try {
      lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async request => {
        if (change === 'replaced owner') lane.replaceOwner();
        else {
          const at = new Date().toISOString();
          await lane.repository.put('symptom_entry', {
            id: 'unrelated-tool-write',
            description: 'Synthetic unrelated write',
            effectiveAt: at,
            recordedAt: at,
            ingestedAt: at,
            provenance: { origin: 'user_reported', sourceRecordIds: [] },
            reviewState: { status: 'unreviewed' },
            status: 'active',
            severity: 0,
          });
        }
        return resultFor(request);
      });
      const loader: HealthObservationPageLoader = Object.assign(
        jest.fn(async () => ({ records: [], nextCursor: null })),
        { readMonthChart: jest.fn(async () => new Promise<never>(() => {})) },
      );
      const view = await renderWithRootSafeArea(
        <HealthRecordsLibraryScreen
          loadObservations={loader}
          onBack={jest.fn()}
          onOpenHealthImport={jest.fn()}
          onOpenDetail={jest.fn()}
        />,
      );
      await fireEvent.press(
        screen.getByTestId('health-record-filter-workouts'),
      );
      await waitFor(() =>
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1),
      );
      if (change === 'unrelated write')
        await waitFor(() =>
          expect(screen.getByLabelText(/120 BPM/)).toBeTruthy(),
        );
      else {
        await waitFor(() =>
          expect(
            screen.queryByTestId('health-records-workout-heart-rate-chart'),
          ).toBeNull(),
        );
        expect(screen.queryByLabelText(/120 BPM/)).toBeNull();
      }
      await view.unmount();
    } finally {
      AppState.currentState = prior;
      lane.close();
    }
  },
);
