import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/focusedNavigator';
import '../../../test-support/mocks/ownedLocalStorage';
import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { deferred } from '../../../test-support/deferred';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { syncCommonObservationChanges } from '../../healthkit/commonObservations/sync';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
import {
  healthKit,
  page,
} from '../../healthkit/commonObservations/testSupport/sync';
import { healthKitSampleChangesCheckpointKey } from '../../healthkit/sampleChangesCheckpoint';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { bindProtectedLocalRepositories } from '../../storage/workoutStepAnchorContract';
import { OverviewMetrics } from './OverviewMetrics';
import { saveOverviewMetricSelection } from './metricSelection';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';
import * as workoutChart from './overviewWorkoutChartDiscard';
import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';

test.each([
  'unmirrored',
  'mirrored',
  'aborted',
  'rolled-back',
  'unmirrored delayed native read',
] as const)(
  'reconciles native Heart Rate deletion once on the same workout cohort (%s)',
  async scenario => {
    const delayed = scenario === 'unmirrored delayed native read';
    const mode = delayed ? 'unmirrored' : scenario;
    const lane = await setup(openOpSqliteFileQueue());
    const db = await openLocalAgentMemoryDatabase();
    const repository = bindProtectedLocalRepositories(
      lane.repository,
      db,
      () => true,
    );
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const now = new Date().toISOString();
    const sample = healthKitSample('heartRate', {
      id: 'synthetic-HR',
      startDate: now,
      endDate: now,
    });
    const anchorKey = healthKitSampleChangesCheckpointKey(
      'heartRate',
      'heartRate',
    );
    const sync = (
      snapshot: ReturnType<typeof page>,
      current = () => true,
      read = healthKit([snapshot]).querySampleChanges,
    ) =>
      syncCommonObservationChanges({
        feature: 'heartRate',
        repository,
        healthKit: { querySampleChanges: read },
        permissionPreviouslyRequested: true,
        now: () => now,
        operationCurrent: current,
      });
    await saveOverviewMetricSelection(repository, ['heartRate']);
    await db.execute('PRAGMA temp_store = MEMORY');
    if (mode === 'mirrored')
      await sync(page({ addedSamples: [sample], cursor: 'previous-anchor' }));
    else
      await repository.putSyncCheckpoint({
        key: anchorKey,
        value: 'previous-anchor',
        updatedAt: now,
      });
    let publication = deferred<OverviewHeartWorkoutSnapshot>();
    const originalBind = workoutChart.bindWorkoutChartDiscard;
    const observe = jest
      .spyOn(workoutChart, 'bindWorkoutChartDiscard')
      .mockImplementation(input =>
        originalBind({
          ...input,
          publish(snapshot) {
            input.publish(snapshot);
            publication.resolve(snapshot);
          },
        }),
      );
    // The native read and real SQLite queue may legitimately outlast a text
    // query's polling deadline. Wait for the actual current workout publisher,
    // then flush its React update and assert the exact rendered value.
    const waitForPublication = async () => {
      await act(async () => {
        const snapshot = await publication.promise;
        expect(snapshot.workout.status).toBe('available');
        expect(snapshot.snapshotCurrent?.()).toBe(true);
      });
    };
    const held = delayed ? lane.holdNativeQuery() : undefined;
    const view = await render(<OverviewMetrics />);
    // Reproduce a legal provider response beyond RNTL's former 1 s deadline.
    // This timer controls only the synthetic provider; it is not a test wait.
    const release = held
      ? setTimeout(() => held.release(true), 1250)
      : undefined;
    try {
      await waitForPublication();
      expect(screen.getByText('120 BPM')).toBeVisible();
      const native = lane.queryWorkoutPeriodHeartRate;
      expect(native).toHaveBeenCalledTimes(1);
      native.mockImplementationOnce(async request => ({
        ...resultFor(request),
        mean: 145,
      }));
      const change = page({
        deletedSampleIds: [sample.id],
        cursor: 'delete-anchor',
      });
      if (mode === 'aborted') {
        let current = true;
        const simulated = jest.fn(async () => {
          current = false;
          return change;
        });
        await act(async () => {
          await expect(sync(change, () => current, simulated)).rejects.toThrow(
            'observation retired',
          );
        });
      } else if (mode === 'rolled-back') {
        await db.execute(`CREATE TEMP TRIGGER synthetic_block_raw_hr_cursor BEFORE UPDATE ON main.healthkit_sync_checkpoints
          WHEN NEW.value='delete-anchor' BEGIN SELECT RAISE(ABORT, 'synthetic rollback'); END`);
        await act(async () => {
          await expect(sync(change)).rejects.toThrow('synthetic rollback');
        });
      } else {
        publication = deferred<OverviewHeartWorkoutSnapshot>();
        await act(async () => {
          const committed = await sync(change);
          expect(committed).toMatchObject({
            upserted: 0,
            deleted: mode === 'mirrored' ? 1 : 0,
            cursorAdvanced: true,
          });
        });
        await waitForPublication();
        expect(screen.getByText('145 BPM')).toBeVisible();
        expect(native).toHaveBeenCalledTimes(2);
        expect(native.mock.calls[1]?.[0].workouts).toEqual(
          native.mock.calls[0]?.[0].workouts,
        );
        await act(async () => {
          await expect(sync(change)).rejects.toThrow(
            'without advancing its cursor',
          );
          await sync(page({ cursor: 'empty-anchor' }));
        });
        expect(native).toHaveBeenCalledTimes(2);
        expect(screen.getByText('145 BPM')).toBeVisible();
        return;
      }
      expect((await repository.getSyncCheckpoint(anchorKey))?.value).toBe(
        'previous-anchor',
      );
      expect(native).toHaveBeenCalledTimes(1);
      expect(screen.getByText('120 BPM')).toBeVisible();
    } finally {
      clearTimeout(release);
      held?.release(true);
      observe.mockRestore();
      await view.unmount();
      AppState.currentState = previous;
      await lane.close();
    }
  },
);
