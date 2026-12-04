import { AppState } from 'react-native';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { HealthObservationPageLoader } from '@orot/storage';
import { renderWithRootSafeArea } from '../../../test-support/safeAreaTestProviders';
import {
  resultFor,
  setup,
} from '../../routes/overview/testSupport/overviewWorkoutCardHarness';
import { syncCommonObservationChanges } from '../commonObservations/sync';
import { healthKitSample } from '../commonObservations/testSupport';
import { healthKit, page } from '../commonObservations/testSyncSupport';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

const empty = /이 기간에 표시할 운동 심박수 기록이 없어요/;
const unavailable = /운동과 연결된 심박수를 확인할 수 없어요/;
const state = () =>
  screen.getByTestId('health-records-workout-month-heart-rate');
const loader: HealthObservationPageLoader = Object.assign(
  jest.fn(async () => ({ records: [], nextCursor: null })),
  { readMonthChart: jest.fn(async () => new Promise<never>(() => {})) },
);

async function openWorkoutFilter() {
  const screenView = await renderWithRootSafeArea(
    <HealthRecordsLibraryScreen
      loadObservations={loader}
      onBack={jest.fn()}
      onOpenHealthImport={jest.fn()}
      onOpenDetail={jest.fn()}
    />,
  );
  await fireEvent.press(screen.getByTestId('health-record-filter-workouts'));
  return screenView;
}

test.each([false, true])(
  'a committed SQLite startup writer permits one fresh workout read even when a lock event occurs: %s',
  async revoked => {
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    const lane = await setup();
    const writer = await lane.holdStartupWriter();
    try {
      const view = await openWorkoutFilter();
      expect(state()).toHaveTextContent(/불러오는 중/);
      expect(state()).not.toHaveTextContent(unavailable);
      expect(lane.queryWorkoutPeriodHeartRate).not.toHaveBeenCalled();
      if (revoked) await act(() => lane.revoke());
      await act(() => writer.release());
      await waitFor(() =>
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1),
      );
      await waitFor(() => expect(state()).not.toHaveTextContent(/불러오는 중/));
      expect(state()).not.toHaveTextContent(unavailable);
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      await writer.release();
      lane.close();
      AppState.currentState = prior;
    }
  },
);

test.each(['unavailable', 'emptyVisible'] as const)(
  'a focused Workout filter with %s refreshes on committed changes, not unrelated or no-op sync',
  async status => {
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    const lane = await setup();
    try {
      lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(
        async request => ({
          ...resultFor(request),
          status,
        }),
      );
      const view = await openWorkoutFilter();
      const provedEmpty = status === 'emptyVisible';
      await waitFor(() =>
        expect(state()).toHaveTextContent(provedEmpty ? empty : unavailable),
      );
      expect(state()).not.toHaveTextContent(provedEmpty ? unavailable : empty);
      expect(screen.queryByLabelText(/\d BPM/)).toBeNull();
      const now = () => new Date().toISOString();
      const workout = healthKitSample('workouts', {
        id: '195dd035-5be5-4124-ad39-113445fb56c4',
        startDate: new Date(Date.now() - 120_000).toISOString(),
        endDate: new Date(Date.now() - 60_000).toISOString(),
      });
      await act(async () => {
        await syncCommonObservationChanges({
          feature: 'steps',
          repository: lane.repository,
          now,
          healthKit: healthKit([
            page({ addedSamples: [healthKitSample('steps')], cursor: 'steps' }),
          ]),
        });
        await syncCommonObservationChanges({
          feature: 'workouts',
          repository: lane.repository,
          now,
          healthKit: healthKit([page({ cursor: 'workout-empty' })]),
        });
      });
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      await act(() =>
        syncCommonObservationChanges({
          feature: 'workouts',
          repository: lane.repository,
          now,
          healthKit: healthKit([
            page({ addedSamples: [workout], cursor: 'workout-change' }),
          ]),
        }),
      );
      await waitFor(() =>
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2),
      );
      expect(
        lane.queryWorkoutPeriodHeartRate.mock.calls[1]?.[0].workouts,
      ).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: workout.id })]),
      );
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      lane.close();
      AppState.currentState = prior;
    }
  },
);

test('an actual late native query result cannot restore a deleted selection', async () => {
  const prior = AppState.currentState;
  AppState.currentState = 'active';
  const lane = await setup();
  let finish: (() => void) | undefined;
  lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(
    request =>
      new Promise(resolve => {
        finish = () => resolve(resultFor(request));
      }),
  );
  try {
    const view = await openWorkoutFilter();
    await waitFor(() => expect(finish).toBeDefined());
    await act(() => notifyLocalDataCleared());
    await act(() => finish?.());
    expect(screen.queryByLabelText(/120 BPM/)).toBeNull();
    expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
    await view.unmount();
  } finally {
    finish?.();
    lane.close();
    AppState.currentState = prior;
  }
});
