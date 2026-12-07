import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { runPreviouslyRequestedHealthKit } from '../../healthkit/autoSync';
import { healthKitAutoSyncCheckpointKey } from '../../healthkit/autoSyncCheckpoint';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
import { page } from '../../healthkit/commonObservations/testSyncSupport';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { bindProtectedLocalRepositories } from '../../storage/workoutStepAnchorContract';
import { OverviewMetrics } from './OverviewMetrics';
import { saveOverviewMetricSelection } from './metricSelection';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';
import {
  assertHeartPanel,
  bindFixturePhase,
  captureOverviewAppState,
} from './testSupport/overviewHeartForegroundFixture';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
// The ordinary rows and the workout row settle independently; neither waits
// for the other. A case may hold the ordinary read to fix the paint order.
const mockOrdinaryRead: { hold?: Promise<void> } = {};
jest.mock('./useOverviewPendingTabRead', () => {
  const actual = jest.requireActual<
    typeof import('./useOverviewPendingTabRead')
  >('./useOverviewPendingTabRead');
  return {
    ...actual,
    loadOverviewCompatibilityProjection: async (
      ...args: Parameters<typeof actual.loadOverviewCompatibilityProjection>
    ) => {
      if (mockOrdinaryRead.hold) await mockOrdinaryRead.hold;
      return actual.loadOverviewCompatibilityProjection(...args);
    },
  };
});

test.each(['at-rest', 'workout-first', 'source', 'lock', 'owner'] as const)(
  'mounted heart rows keep their value on return and handle explicit events: %s',
  async mode => {
    const lane = await setup(openOpSqliteFileQueue());
    const database = await openLocalAgentMemoryDatabase();
    const repository = bindProtectedLocalRepositories(
      lane.repository,
      database,
      () => true,
    );
    jest.mocked(openLocalStorage).mockResolvedValue(repository);
    const old = AppState.currentState;
    const oldDiagnostics = NativeModules.OrotProviderDiagnostics;
    const report = jest.fn();
    NativeModules.OrotProviderDiagnostics = { enabled: true, report };
    AppState.currentState = 'active';
    const now = new Date().toISOString();
    const features = [
      'heartRate',
      'restingHeartRate',
      'walkingHeartRateAverage',
    ] as const;
    const pages = new Map(
      features.map((feature, index) => [
        feature,
        page({
          addedSamples: [
            healthKitSample(feature, {
              id: 'sample-' + feature,
              startDate: now,
              endDate: now,
              value: [74, 56, 86][index],
            }),
          ],
          cursor: 'initial-' + feature,
        }),
      ]),
    );
    const steps = page({
      addedSamples: [
        healthKitSample('steps', {
          id: 'real-step-1',
          startDate: now,
          endDate: now,
          value: 643,
        }),
      ],
      cursor: 'step-1',
    });
    const bridge = {
      querySampleChanges: jest.fn(async ({ feature }: { feature: string }) => {
        if (feature === 'steps') return steps;
        const match = pages.get(feature as (typeof features)[number]);
        if (!match) throw new Error('Unexpected synthetic feature.');
        return match;
      }),
    };
    const run = () =>
      runPreviouslyRequestedHealthKit(
        { repository, healthKit: bridge, now: () => now },
        'automatic',
      );
    const selectImport = (
      feature: Parameters<typeof healthKitAutoSyncCheckpointKey>[0],
      enabled = true,
    ) =>
      repository.transaction(writer =>
        writer.putSyncCheckpoint({
          key: healthKitAutoSyncCheckpointKey(feature),
          value: enabled ? 'requested' : 'disabled',
          updatedAt: now,
        }),
      );
    await saveOverviewMetricSelection(repository, ['heartRate']);
    // Match the stock warm memory-only read path, so no setup PRAGMA is a confounder.
    await database.execute('PRAGMA temp_store = MEMORY');
    for (const feature of features) await selectImport(feature);
    await run();
    for (const feature of features) await selectImport(feature, false);
    await selectImport('steps');
    bridge.querySampleChanges.mockClear();
    let releaseOrdinary = () => {};
    if (mode === 'workout-first')
      mockOrdinaryRead.hold = new Promise<void>(resolve => {
        releaseOrdinary = resolve;
      });
    const app = captureOverviewAppState();
    const view = await render(<OverviewMetrics />);
    const phase = bindFixturePhase(lane.transition);
    let releaseBridge!: () => void;
    const extraBridge = new Promise<void>(resolve => {
      releaseBridge = resolve;
    });
    try {
      if (mode === 'workout-first') {
        // The settled workout row paints while the ordinary rows still load.
        await screen.findByText('120 BPM');
        expect(screen.queryByText('74 BPM')).toBeNull();
        expect(
          screen.getByTestId('overview-widget-skeleton-heartRate', {
            includeHiddenElements: true,
          }),
        ).toBeTruthy();
        await act(async () => releaseOrdinary());
      }
      // Wait for every reading, not only the first one to paint.
      for (const bpm of ['120 BPM', '74 BPM', '56 BPM', '86 BPM'])
        await screen.findByText(bpm);
      expect(assertHeartPanel()).toHaveTextContent('120 BPM');
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      if (mode === 'at-rest' || mode === 'workout-first') {
        for (const move of [
          phase,
          app.move,
          (next: 'inactive' | 'background' | 'active') => {
            AppState.currentState = next;
            lane.transition(next);
          },
        ]) {
          const before = lane.statements.mock.calls.length;
          await act(async () => {
            move('inactive');
            move('background');
            move('active');
          });
          expect(lane.statements.mock.calls.slice(before)).toEqual([]);
          expect(assertHeartPanel()).toHaveTextContent('120 BPM');
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        }
        return;
      }
      report.mockClear();
      lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async input => {
        await extraBridge;
        return { ...resultFor(input), mean: 146 };
      });
      await act(async () => {
        phase('inactive');
        phase('background');
        phase('active');
      });
      // This is the production foreground operation; its native results are
      // synthetic, but the record, anchored cursor and status commits are not.
      await act(async () => {
        expect(await run()).toEqual({
          status: 'complete',
          attemptedFeatures: ['steps'],
        });
        const stepsRead = await repository.listHealthObservationPage(null, 10, {
          category: 'steps',
          toInclusive: now,
        });
        expect(stepsRead.records).toHaveLength(1);
      });
      expect(bridge.querySampleChanges).toHaveBeenCalledTimes(1);
      expect(assertHeartPanel()).toHaveTextContent('120 BPM');
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(report).not.toHaveBeenCalledWith(
        'workout_period',
        'overview_cause',
        'ownerRecheck',
      );
      const originalCohort =
        lane.queryWorkoutPeriodHeartRate.mock.calls[0]?.[0].workouts;
      await act(async () => {
        if (mode === 'source') {
          await selectImport('steps', false);
          await selectImport('heartRate');
          pages.set(
            'heartRate',
            page({
              addedSamples: [
                healthKitSample('heartRate', {
                  id: 'sample-heartRate',
                  startDate: now,
                  endDate: now,
                  value: 96,
                }),
              ],
              cursor: 'updated-heart-rate',
            }),
          );
          expect(await run()).toEqual({
            status: 'complete',
            attemptedFeatures: ['heartRate'],
          });
        } else if (mode === 'lock') {
          lane.revoke();
        } else {
          lane.replaceOwner();
          notifyLocalDataCleared();
          phase('inactive');
          phase('background');
          phase('active');
        }
      });
      if (mode === 'source') {
        expect(assertHeartPanel()).toHaveTextContent('120 BPM');
        expect(screen.queryByText('96 BPM')).toBeNull();
        await act(async () => releaseBridge());
        expect(await screen.findByText('146 BPM')).toBeVisible();
        expect(await screen.findByText('96 BPM')).toBeVisible();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
        expect(
          lane.queryWorkoutPeriodHeartRate.mock.calls[1]?.[0].workouts,
        ).toEqual(originalCohort);
      } else if (mode === 'lock') {
        expect(assertHeartPanel()).toHaveTextContent('120 BPM');
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      } else {
        await waitFor(() => expect(screen.queryByText('120 BPM')).toBeNull());
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      }
    } finally {
      releaseOrdinary();
      delete mockOrdinaryRead.hold;
      releaseBridge();
      await view.unmount();
      app.restore();
      AppState.currentState = old;
      NativeModules.OrotProviderDiagnostics = oldDiagnostics;
      await lane.close();
    }
  },
);
