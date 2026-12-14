import { AppState, type AppStateStatus } from 'react-native';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { HealthObservationPageLoader } from '@orot/storage';
import { renderWithRootSafeArea } from '../../../test-support/safeAreaTestProviders';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { notifyWorkoutImportCommitted } from '../workoutImportEvents';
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

test.each([
  'same',
  'deleted while locked',
  'locked',
  'source revised',
  'background',
  'background locked',
] as const)(
  'same Records route retains its snapshot until the workout commit signal: %s',
  async mode => {
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    const lane = await setup();
    const callbacks = new Set<(phase: AppStateStatus) => void>();
    const subscribe = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_kind, cb) => {
        callbacks.add(cb);
        return {
          remove: () => {
            callbacks.delete(cb);
          },
        };
      });
    const phase = (state: 'active' | 'inactive' | 'background') =>
      act(() => {
        AppState.currentState = state;
        lane.transition(state);
        for (const cb of [...callbacks]) cb(state);
      });
    let release!: (value: ReturnType<typeof resultFor>) => void;
    const held = new Promise<ReturnType<typeof resultFor>>(done => {
      release = done;
    });
    try {
      const loader: HealthObservationPageLoader = Object.assign(
        jest.fn(async () => ({ records: [], nextCursor: null })),
        { readMonthChart: jest.fn(async () => new Promise<never>(() => {})) },
      );
      lane.queryWorkoutPeriodHeartRate
        .mockImplementationOnce(async request => resultFor(request))
        .mockReturnValueOnce(held);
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
        expect(screen.getByLabelText(/120 BPM/)).toBeTruthy(),
      );
      await phase('inactive');
      expect(screen.queryByLabelText(/120 BPM/)).toBeTruthy();
      if (mode === 'source revised')
        await lane.repository.put('health_observation', {
          ...lane.first,
          provenance: {
            ...lane.first.provenance,
            source: {
              ...lane.first.provenance.source,
              system: 'healthkit',
              sourceIdentifier: 'fixture.changed.record',
            },
          },
        });
      if (mode === 'background' || mode === 'background locked') {
        await phase('background');
        expect(screen.queryByLabelText(/120 BPM/)).toBeTruthy();
      }
      if (mode === 'locked' || mode === 'background locked') {
        await act(() => lane.revoke());
        expect(screen.getByLabelText(/120 BPM/)).toBeVisible();
      }
      await phase('active');
      expect(screen.getByLabelText(/120 BPM/)).toBeVisible();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      if (mode === 'source revised') {
        await act(() => notifyWorkoutImportCommitted());
        await waitFor(() =>
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2),
        );
        expect(
          lane.queryWorkoutPeriodHeartRate.mock.calls[1]?.[0].workouts,
        ).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ sourceBundle: 'fixture.changed.record' }),
          ]),
        );
        const query = lane.queryWorkoutPeriodHeartRate.mock.calls[1]![0];
        await act(() => release(resultFor(query)));
        expect(await screen.findByLabelText(/120 BPM/)).toBeVisible();
      }
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      await act(() => lane.revoke());
      expect(screen.getByLabelText(/120 BPM/)).toBeVisible();
      if (mode === 'deleted while locked') {
        await act(() =>
          notifyLocalSourceDeleted('local', new Set(['unknown'])),
        );
        expect(screen.queryByLabelText(/120 BPM/)).toBeNull();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        await act(() => lane.restoreProtection());
        await waitFor(() =>
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2),
        );
        expect(screen.queryByLabelText(/120 BPM/)).toBeNull();
        const request = lane.queryWorkoutPeriodHeartRate.mock.calls[1]![0];
        await act(() => release({ ...resultFor(request), mean: 124 }));
        expect(await screen.findByLabelText(/124 BPM/)).toBeVisible();
      }
      await view.unmount();
    } finally {
      const req = lane.queryWorkoutPeriodHeartRate.mock.calls[1]?.[0];
      if (req) release(resultFor(req));
      subscribe.mockRestore();
      AppState.currentState = prior;
      lane.close();
    }
  },
);
