import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/observableFocus';
import '../../../test-support/mocks/overviewDatabase';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import {
  openLocalAgentMemoryDatabase,
  readIsolatedOverview,
  isCurrentLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { bindOverviewReadContinuity } from '../../storage/overviewReadContinuity';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { openMigratedMemoryDatabase } from '../../../test-support/withMigratedDatabase';
import OverviewRoute from '../OverviewRoute';
import {
  createStartupOverviewHandoff,
  StartupOverviewContext,
} from './startupOverviewHandoff';
import { saveOverviewMetricSelection } from './metricSelection';
import {
  captureOverviewAppState,
  comparisonMetric as metric,
} from './testSupport/overviewHeartForegroundFixture';
import { setup } from './testSupport/overviewWorkoutCardHarness';

test.each([
  'unchanged',
  'adopted-unchanged',
  'native-lock-aba',
  'protected-lock',
  'different-zone',
  'unrelated-write',
  'selection-change',
  'writer-replaced-after-clear',
  'missing-native-proof',
] as const)(
  'preserves ordinary chart continuity across an interrupted workout: %s',
  async outcome => {
    const lane = await setup();
    const originalPhase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const confirm = jest.mocked(readIsolatedOverview);
    // Hold the first native workout read so backgrounding interrupts it.
    let enterWorkout!: () => void;
    let releaseWorkout!: () => void;
    const workoutEntered = new Promise<void>(resolve => {
      enterWorkout = resolve;
    });
    const workoutHeld = new Promise<void>(resolve => {
      releaseWorkout = resolve;
    });
    const nativeResult =
      lane.queryWorkoutPeriodHeartRate.getMockImplementation()!;
    lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async request => {
      enterWorkout();
      await workoutHeld;
      const result = await nativeResult(request);
      return outcome === 'writer-replaced-after-clear'
        ? { ...result, mean: 169 }
        : result;
    });
    const resolved = new Intl.DateTimeFormat().resolvedOptions();
    let timeZone = resolved.timeZone;
    const timezone = jest
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockImplementation(() => ({ ...resolved, timeZone }));

    // A changed or missing native lock generation no longer takes part.
    let generation = '01010101-0101-0101-0101-010101010101';
    const restoreExecution = installNativeModule(
      'ConversationExecutionModule',
      outcome === 'missing-native-proof'
        ? {}
        : { encounterProtectedDataGeneration: async () => generation },
    );
    const owner = await openLocalAgentMemoryDatabase();
    let replacement:
      Awaited<ReturnType<typeof openMigratedMemoryDatabase>> | undefined;
    confirm.mockImplementation(async (_when, _signal, publish) => {
      const first = confirm.mock.calls.length === 1;
      const readOwner = await openLocalAgentMemoryDatabase();
      const ownerIsCurrent = () => isCurrentLocalAgentMemoryDatabase(readOwner);
      const continuity = bindOverviewReadContinuity(
        {
          owner: readOwner,
          ownerIsCurrent,
          protectedChart: true,
          publish,
        },
        async () => ownerIsCurrent(),
      );
      if (!(await continuity.confirm())) return 'discarded';
      continuity.publish({
        selection:
          !first && outcome === 'selection-change'
            ? ['sleep', 'steps']
            : ['sleep', 'heartRate'],
        chart: {
          metrics: {
            heartRate: metric('heartRate', first ? 74 : 78),
            sleep: metric('sleep', 410),
          },
          quantityTruncated: false,
        },
      });
      return 'published';
    });
    const startup =
      outcome === 'adopted-unchanged'
        ? createStartupOverviewHandoff()
        : undefined;
    startup?.prepare(async (now, controller) => {
      let loan:
        | import('../../storage/startupOverviewProjection').StartupOverviewLoan
        | undefined;
      await confirm(now, controller.signal, (snapshot, continuity) => {
        loan = {
          snapshot,
          ...(continuity ? { continuity } : {}),
          confirm: async () => true,
          current: () => true,
        };
      });
      return loan;
    });
    const view = await render(
      <StartupOverviewContext.Provider value={startup}>
        <NavigationRouteScrollView>
          <OverviewRoute
            appointment={null}
            appointmentState="ready"
            onOpenSchedule={jest.fn()}
            onEditMetricSelection={jest.fn()}
          />
        </NavigationRouteScrollView>
      </StartupOverviewContext.Provider>,
    );
    try {
      await workoutEntered;
      expect(await screen.findByText('74 BPM')).toBeVisible();
      expect(screen.getByTestId('overview-recent-change-sleep')).toBeVisible();
      expect(confirm).toHaveBeenCalledTimes(1);
      await act(async () => {
        app.move('background');
        lane.transition('background');
      });
      if (outcome === 'native-lock-aba')
        generation = '02020202-0202-0202-0202-020202020202';
      if (outcome === 'different-zone') timeZone = 'Antarctica/Troll';
      if (outcome === 'protected-lock') {
        await act(() => lane.revoke());
        expect(screen.getByText('74 BPM')).toBeVisible();
        await act(() => lane.restoreProtection());
      }
      if (outcome === 'writer-replaced-after-clear') {
        replacement = await openMigratedMemoryDatabase();
        const next = guardedNativeDatabase(replacement.database);
        lane.replaceOwner();
        jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(next);
        jest
          .mocked(isCurrentLocalAgentMemoryDatabase)
          .mockImplementation(candidate => candidate === next);
        lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(
          async request => {
            expect(request.workouts).toEqual([]);
            return {
              status: 'emptyVisible',
              workoutCohortPolicy: 'exact-visible-native-cohort',
            };
          },
        );
        await act(() => notifyLocalDataCleared());
        expect(screen.queryByText('74 BPM')).toBeNull();
        expect(confirm).toHaveBeenCalledTimes(1);
      }
      if (outcome === 'selection-change')
        await act(() =>
          saveOverviewMetricSelection(lane.repository, ['sleep', 'steps']),
        );
      if (outcome === 'unrelated-write')
        await owner.execute(
          'UPDATE health_observations SET ingested_at = ingested_at',
        );
      await act(async () => {
        app.move('active');
        lane.transition('active');
      });
      if (outcome === 'writer-replaced-after-clear') {
        expect(screen.queryByText('169 BPM')).toBeNull();
        expect(screen.queryByText('120 BPM')).toBeNull();
      }
      await act(async () => releaseWorkout());
      // Lock and irrelevant writes retain the chart. A committed data clear,
      // different civil window, or explicit selection change retires it.
      const retained = [
        'unchanged',
        'adopted-unchanged',
        'native-lock-aba',
        'protected-lock',
        'missing-native-proof',
        'unrelated-write',
      ].includes(outcome);
      if (retained) {
        await waitFor(() => expect(screen.getByText('120 BPM')).toBeVisible());
        expect(screen.getByText('74 BPM')).toBeVisible();
      } else if (outcome === 'selection-change') {
        await waitFor(() => expect(screen.queryByText('74 BPM')).toBeNull());
        // Only the interrupted first read; the removed card is not reread.
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      } else {
        expect(await screen.findByText('78 BPM')).toBeVisible();
        expect(screen.queryByText('74 BPM')).toBeNull();
        if (outcome === 'writer-replaced-after-clear') {
          expect(screen.queryByText('169 BPM')).toBeNull();
          expect(screen.queryByText('120 BPM')).toBeNull();
          expect(
            lane.queryWorkoutPeriodHeartRate.mock.calls.map(
              ([request]) => request.workouts.length,
            ),
          ).toEqual([2, 0]);
        }
      }
      expect(screen.getByTestId('overview-recent-change-sleep')).toBeVisible();
      expect(confirm).toHaveBeenCalledTimes(retained ? 1 : 2);
    } finally {
      releaseWorkout();
      await view.unmount();
      timezone.mockRestore();
      restoreExecution();
      app.restore();
      AppState.currentState = originalPhase;
      await replacement?.close();
      await lane.close();
    }
  },
);
