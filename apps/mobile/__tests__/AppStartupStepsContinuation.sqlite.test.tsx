import { setColdOverviewOwner } from '../test-support/coldOverviewOwnerAppMocks';
import { act, render, screen } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import App from '../App';
import { createAppointmentStore } from '../test-support/appointmentStore';
import { appearanceStore } from '../src/assistantAppearance/appearanceStore';
import { rootURLBridge } from '../src/appEntry/rootURLBridge';
import { startupSplashCeilingMs } from '../src/appEntry/StartupOverviewCanonicalEntry';
import { syncLocalPreviouslyRequestedHealthKit } from '../src/healthkit/autoSyncLocal';
import { saveOverviewWidgetSelection } from '../src/routes/overview/metricSelection';
import { readOverviewHeartWorkout } from '../src/routes/overview/readOverviewHeartWorkout';
import { notifyLocalSourceDeleted } from '../src/storage/localDataClearEvents';
import {
  fixture,
  first,
} from '../src/storage/testSupport/overviewRefocusSqliteFixture';
import { healthObservation } from '../../../packages/storage/__tests__/localQueryTestSupport';

test.each([true, false])(
  'configured App settles before the ceiling after a pre-reveal chart invalidation, Steps selected: %s',
  async stepsSelected => {
    jest.clearAllMocks();
    const f = await fixture();
    const automatic = jest.mocked(syncLocalPreviouslyRequestedHealthKit);
    const appearance = jest.mocked(appearanceStore.load);
    const savedLoad = appearance.getMockImplementation();
    const workout = jest.mocked(readOverviewHeartWorkout);
    const heldWorkout =
      Promise.withResolvers<Awaited<ReturnType<typeof workout>>>();
    workout.mockImplementationOnce(() => heldWorkout.promise);
    jest.useFakeTimers();
    jest.setSystemTime(first);
    const direct = jest.fn(f.read);
    const initial = jest.fn(f.read.readInitial);
    const continuation = jest.fn(f.read.readDisplaySteps);
    const chosen = createRecordRepository(f.database);
    await saveOverviewWidgetSelection(
      chosen,
      stepsSelected ? ['heartRate', 'steps'] : ['heartRate'],
    );
    await chosen.put('health_observation', {
      ...healthObservation(
        'synthetic-steps',
        'step_count',
        new Date(first - 3600000).toISOString(),
      ),
      value: { kind: 'quantity', unit: 'count', amount: 321 },
      ingestedAt: new Date(first).toISOString(),
    });
    setColdOverviewOwner(
      f.database,
      Object.assign(direct, f.read, {
        readInitial: initial,
        readDisplaySteps: continuation,
      }),
    );
    jest.mocked(rootURLBridge.peek).mockResolvedValue(null);
    appearance.mockImplementation(async configure => {
      configure?.(f.database);
      return { avatar: 'neutral', name: null };
    });
    const appointments = createAppointmentStore([]);
    const view = await render(
      <App
        loadAppointments={async () => appointments.repository}
        loadRecordings={async () => []}
      />,
    );
    const advanceUntil = async (condition: () => boolean) => {
      for (let attempt = 0; attempt < 100 && !condition(); attempt++)
        await act(async () => jest.advanceTimersByTimeAsync(25));
      expect(condition()).toBe(true);
    };
    try {
      await advanceUntil(() => workout.mock.calls.length === 1);
      expect(initial).toHaveBeenCalledTimes(1);
      expect(automatic).not.toHaveBeenCalled();
      expect(screen.getByTestId('startup-surface')).toBeVisible();

      // Real commit invalidation after the first protected chart publishes, while its
      // independent Workout receipt is held. The new chart takes the ordinary read path.
      await act(async () => notifyLocalSourceDeleted('local'));
      await advanceUntil(() => automatic.mock.calls.length === 1);
      expect(Date.now() - first).toBeLessThan(startupSplashCeilingMs);
      expect(screen.queryByTestId('startup-surface')).toBeNull();
      expect(direct).toHaveBeenCalledTimes(1);
      expect(continuation).toHaveBeenCalledTimes(stepsSelected ? 1 : 0);
      expect(screen.getByTestId('overview-heart-panel')).toBeVisible();
      if (stepsSelected)
        expect(screen.queryAllByLabelText(/321걸음/u).length).toBeGreaterThan(
          0,
        );
    } finally {
      heldWorkout.resolve({ result: { status: 'unavailable' } });
      await view.unmount();
      if (savedLoad) appearance.mockImplementation(savedLoad);
      jest.useRealTimers();
      f.close();
    }
  },
);
