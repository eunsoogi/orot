import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { AppState } from 'react-native';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import type { HealthObservationPageLoader } from '@orot/storage';
import { renderWithRootSafeArea } from '../../../test-support/safeAreaTestProviders';
import {
  resultFor,
  setup,
} from '../../routes/overview/testSupport/overviewWorkoutCardHarness';
import { commitHealthKitChanges } from '../commitHealthKitChanges';
import { syncCommonObservationChanges } from '../commonObservations/sync';
import { healthKitSample } from '../commonObservations/testSupport';
import { healthKit, page } from '../commonObservations/testSupport/sync';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';
import { HealthRecordsLibraryScreen } from '../HealthRecordsLibraryScreen';
import { bindFixtureRecordsRepository } from '../testSupport/recordsObservedCommitFixture';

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
  'a committed SQLite startup writer admits a workout read only while protected data is available: locked=%s',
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
      if (revoked) {
        expect(state()).toHaveTextContent(unavailable);
        expect(lane.queryWorkoutPeriodHeartRate).not.toHaveBeenCalled();
        await act(() => lane.restoreProtection());
      }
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
      // Mirror the production startup binding before committing this fixture's pages.
      await bindFixtureRecordsRepository(lane.repository);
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

// An unchanged month key cannot restart a retired effect. Exercise the
// mounted category and the accessible reading, not just the page loader.
test.each(['steps', 'workout', 'unknown', 'lock', 'clear'] as const)(
  'a settled month handles a %s invalidation without stranding the chart',
  async mode => {
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    const lane = await setup();
    const query = lane.queryWorkoutPeriodHeartRate;
    let finish: (() => void) | undefined;
    try {
      const view = await openWorkoutFilter();
      expect(await screen.findByLabelText(/120 BPM/)).toBeVisible();
      query.mockImplementationOnce(
        request =>
          new Promise(resolve => {
            finish = () => resolve({ ...resultFor(request), mean: 123 });
          }),
      );
      await act(async () => {
        if (mode === 'steps') {
          notifyLocalSourceDeleted('local', new Set(['other']), {
            records: new Map([
              ['other', { kind: 'health_observation', concept: 'step_count' }],
            ]),
          });
        } else if (mode === 'workout') {
          await commitHealthKitChanges(lane.repository, async writer =>
            Number(await writer.delete('health_observation', lane.second.id)),
          );
        } else if (mode === 'lock') lane.revoke();
        else if (mode === 'clear') notifyLocalDataCleared();
        else notifyLocalSourceDeleted('local', new Set(['unknown']));
      });
      const recheck = mode === 'workout' || mode === 'unknown';
      if (mode === 'steps' || mode === 'lock') {
        expect(screen.getByLabelText(/120 BPM/)).toBeVisible();
      } else {
        expect(screen.queryByLabelText(/120 BPM/)).toBeNull();
        const status = () => within(state()).getByRole('status');
        if (recheck) {
          expect(status()).toHaveTextContent(/불러오는 중/);
          await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
          if (mode === 'workout') {
            expect(query.mock.calls[1]![0].workouts).toHaveLength(1);
            await act(() => finish?.());
            expect(await screen.findByLabelText(/123 BPM/)).toBeVisible();
          } else {
            await act(() => lane.revoke());
            await act(() => finish?.());
            expect(screen.queryByLabelText(/BPM/)).toBeNull();
            expect(status()).toHaveTextContent(unavailable);
          }
        } else expect(status()).toHaveTextContent(unavailable);
      }
      expect(query).toHaveBeenCalledTimes(recheck ? 2 : 1);
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      finish?.();
      await lane.close();
      AppState.currentState = prior;
    }
  },
);
